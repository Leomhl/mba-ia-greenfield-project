import { randomUUID } from 'node:crypto';
import { parse } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  ChannelNotFoundException,
  VideoAccessDeniedException,
  VideoNotFoundException,
  VideoPartOutOfRangeException,
  VideoUploadClosedException,
  VideoUploadExpiredException,
  VideoUploadIncompleteException,
} from '../common/exceptions/domain.exception';
import appConfig from '../config/app.config';
import videosConfig from '../config/videos.config';
import { isPgUniqueViolationOnColumn } from '../database/pg-errors.util';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import { StorageService } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import type { VideoDto, VideoStatusDto } from './dto/video-response.dto';
import type {
  CreatedVideoDto,
  SignedPartsDto,
  UploadLayoutDto,
  UploadProgressDto,
} from './dto/video-upload-response.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId, isPublicId } from './public-id.util';
import {
  countUploadParts,
  getUploadPartSize,
  isUploadComplete,
} from './video-upload.util';
import {
  PLAYBACK_URL_TTL_SECONDS,
  TITLE_MAX_LENGTH,
  UPLOAD_PART_URL_TTL_SECONDS,
} from './videos.constants';

const MAX_PUBLIC_ID_ATTEMPTS = 5;

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videosRepository: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly producer: VideoProcessingProducer,
    @Inject(videosConfig.KEY)
    private readonly config: ConfigType<typeof videosConfig>,
    @Inject(appConfig.KEY)
    private readonly app: ConfigType<typeof appConfig>,
  ) {}

  async startUpload(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<CreatedVideoDto> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new ChannelNotFoundException();

    const id = randomUUID();
    const storageKey = `videos/${id}/source`;
    const uploadId = await this.storageService.createMultipartUpload(
      storageKey,
      dto.content_type,
    );

    try {
      const video = await this.insertDraft({
        id,
        channel_id: channel.id,
        title: dto.title ?? this.titleFromFilename(dto.filename),
        original_filename: dto.filename,
        content_type: dto.content_type,
        size_bytes: dto.size_bytes,
        storage_key: storageKey,
        upload_id: uploadId,
        upload_part_size_bytes: this.config.uploadPartSizeBytes,
      });
      return {
        id: video.public_id,
        title: video.title,
        status: video.status,
        url: this.videoUrl(video),
        upload: this.uploadLayout(video),
      };
    } catch (err) {
      await this.storageService.abortMultipartUpload(storageKey, uploadId);
      throw err;
    }
  }

  async getUploadProgress(
    userId: string,
    publicId: string,
  ): Promise<UploadProgressDto> {
    const video = await this.findOwnedDraft(userId, publicId);
    const parts = await this.storageService.listParts(
      video.storage_key,
      video.upload_id,
    );
    if (!parts) throw new VideoUploadExpiredException();

    return {
      ...this.uploadLayout(video),
      uploaded_parts: parts.map((part) => part.partNumber),
    };
  }

  async signUploadParts(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignedPartsDto> {
    const video = await this.findOwnedDraft(userId, publicId);
    const { total_parts: totalParts } = this.uploadLayout(video);
    if (partNumbers.some((partNumber) => partNumber > totalParts)) {
      throw new VideoPartOutOfRangeException(totalParts);
    }

    const expiresAt = new Date(Date.now() + UPLOAD_PART_URL_TTL_SECONDS * 1000);
    const parts = await Promise.all(
      partNumbers.map(async (partNumber) => {
        const sizeBytes = getUploadPartSize(
          partNumber,
          video.size_bytes,
          video.upload_part_size_bytes,
        );
        const url = await this.storageService.signUploadPart(
          video.storage_key,
          video.upload_id,
          partNumber,
          sizeBytes,
          UPLOAD_PART_URL_TTL_SECONDS,
        );
        return { part_number: partNumber, size_bytes: sizeBytes, url };
      }),
    );

    return { parts, expires_at: expiresAt };
  }

  /** Safe to repeat: a call after the first one returns the current status. */
  async completeUpload(
    userId: string,
    publicId: string,
  ): Promise<VideoStatusDto> {
    const video = await this.findOwned(userId, publicId);
    if (video.status !== VideoStatus.DRAFT) return this.toStatus(video);

    await this.finishMultipartUpload(video);

    const { affected } = await this.videosRepository.update(
      { id: video.id, status: VideoStatus.DRAFT },
      { status: VideoStatus.PROCESSING },
    );
    if (affected) await this.publishProcessing(video.id);

    return this.toStatus(await this.findOwned(userId, publicId));
  }

  async getStatus(userId: string, publicId: string): Promise<VideoStatusDto> {
    return this.toStatus(await this.findOwned(userId, publicId));
  }

  async getReadyVideo(publicId: string): Promise<VideoDto> {
    const video = await this.findReady(publicId);
    const url = this.videoUrl(video);
    return {
      id: video.public_id,
      title: video.title,
      url,
      duration_seconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      size_bytes: video.size_bytes,
      content_type: video.content_type,
      metadata: video.metadata,
      stream_url: `${url}/stream`,
      download_url: `${url}/download`,
      thumbnail_url: `${url}/thumbnail`,
      channel: {
        name: video.channel.name,
        nickname: video.channel.nickname,
      },
      created_at: video.created_at,
    };
  }

  async getStreamUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.storageService.getPublicUrl(
      video.storage_key,
      PLAYBACK_URL_TTL_SECONDS,
    );
  }

  async getDownloadUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.storageService.getPublicUrl(
      video.storage_key,
      PLAYBACK_URL_TTL_SECONDS,
      video.original_filename,
    );
  }

  async getThumbnailUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.storageService.getPublicUrl(
      video.thumbnail_key!,
      PLAYBACK_URL_TTL_SECONDS,
    );
  }

  private async insertDraft(
    draft: Omit<Partial<Video>, 'channel' | 'public_id'>,
  ): Promise<Video> {
    for (let attempt = 1; ; attempt++) {
      const video = this.videosRepository.create({
        ...draft,
        status: VideoStatus.DRAFT,
        public_id: generatePublicId(),
      });
      try {
        await this.videosRepository.insert(video);
        return video;
      } catch (err) {
        const collided = isPgUniqueViolationOnColumn(err, 'public_id');
        if (!collided || attempt === MAX_PUBLIC_ID_ATTEMPTS) throw err;
      }
    }
  }

  private async finishMultipartUpload(video: Video): Promise<void> {
    const parts = await this.storageService.listParts(
      video.storage_key,
      video.upload_id,
    );
    if (parts) {
      if (
        !isUploadComplete(parts, video.size_bytes, video.upload_part_size_bytes)
      ) {
        throw new VideoUploadIncompleteException();
      }
      await this.storageService.completeMultipartUpload(
        video.storage_key,
        video.upload_id,
        parts,
      );
    }

    // Without the multipart upload, the object only exists if an earlier call
    // completed it and stopped before updating the database.
    const sizeBytes = await this.storageService.getObjectSize(
      video.storage_key,
    );
    if (sizeBytes !== video.size_bytes) throw new VideoUploadExpiredException();
  }

  private async publishProcessing(videoId: string): Promise<void> {
    try {
      await this.producer.publish(videoId);
    } catch (err) {
      // The file is stored and the status is saved. The worker republishes
      // videos left without a job, so the request does not have to fail.
      this.logger.error(
        `Could not publish the processing job of video ${videoId}`,
        err,
      );
    }
  }

  private async findOwned(userId: string, publicId: string): Promise<Video> {
    if (!isPublicId(publicId)) throw new VideoNotFoundException();
    const video = await this.videosRepository
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .innerJoinAndSelect('video.channel', 'channel')
      .where('video.public_id = :publicId', { publicId })
      .getOne();
    if (!video) throw new VideoNotFoundException();
    if (video.channel.user_id !== userId) {
      throw new VideoAccessDeniedException();
    }
    return video;
  }

  private async findOwnedDraft(
    userId: string,
    publicId: string,
  ): Promise<Video> {
    const video = await this.findOwned(userId, publicId);
    if (video.status !== VideoStatus.DRAFT) {
      throw new VideoUploadClosedException();
    }
    return video;
  }

  private async findReady(publicId: string): Promise<Video> {
    if (!isPublicId(publicId)) throw new VideoNotFoundException();
    const video = await this.videosRepository.findOne({
      where: { public_id: publicId, status: VideoStatus.READY },
      relations: ['channel'],
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  private titleFromFilename(filename: string): string {
    return [...parse(filename).name].slice(0, TITLE_MAX_LENGTH).join('');
  }

  private uploadLayout(video: Video): UploadLayoutDto {
    return {
      part_size_bytes: video.upload_part_size_bytes,
      total_parts: countUploadParts(
        video.size_bytes,
        video.upload_part_size_bytes,
      ),
    };
  }

  private videoUrl(video: Video): string {
    return `${this.app.url}/videos/${video.public_id}`;
  }

  private toStatus(video: Video): VideoStatusDto {
    return {
      id: video.public_id,
      title: video.title,
      url: this.videoUrl(video),
      status: video.status,
      error_reason: video.error_reason,
      updated_at: video.updated_at,
    };
  }
}
