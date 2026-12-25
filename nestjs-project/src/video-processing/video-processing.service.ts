import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { FfmpegService } from './ffmpeg.service';

const INPUT_URL_TTL_SECONDS = 2 * 60 * 60;
/** Skips the black frames that often open a video. */
const THUMBNAIL_POSITION = 0.1;
const STUCK_AFTER_SECONDS = 60;

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videosRepository: Repository<Video>,
    private readonly storageService: StorageService,
    private readonly ffmpegService: FfmpegService,
    private readonly producer: VideoProcessingProducer,
  ) {}

  /** Safe to repeat: only videos in `processing` are touched. */
  async processVideo(videoId: string): Promise<void> {
    const video = await this.videosRepository.findOneBy({
      id: videoId,
      status: VideoStatus.PROCESSING,
    });
    if (!video) {
      this.logger.warn(`Video ${videoId} is not waiting for processing`);
      return;
    }

    const url = await this.storageService.getInternalUrl(
      video.storage_key,
      INPUT_URL_TTL_SECONDS,
    );
    const probe = await this.ffmpegService.probe(url);
    const thumbnail = await this.ffmpegService.captureFrame(
      url,
      probe.durationSeconds * THUMBNAIL_POSITION,
    );

    const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
    await this.storageService.putObject(thumbnailKey, thumbnail, 'image/jpeg');

    await this.videosRepository.update(
      { id: video.id, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        thumbnail_key: thumbnailKey,
        duration_seconds: probe.durationSeconds,
        width: probe.width,
        height: probe.height,
        metadata: probe.metadata,
      },
    );
    this.logger.log(`Video ${video.id} is ready`);
  }

  async markAsFailed(videoId: string, reason: string): Promise<void> {
    await this.videosRepository.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      { status: VideoStatus.ERROR, error_reason: reason },
    );
  }

  /**
   * Covers a publish lost between the database and the queue. Videos whose job
   * still exists are not affected, because the queue ignores the repetition.
   */
  async republishStuckVideos(): Promise<void> {
    const videos = await this.videosRepository
      .createQueryBuilder('video')
      .where('video.status = :status', { status: VideoStatus.PROCESSING })
      .andWhere(`video.updated_at < now() - make_interval(secs => :seconds)`, {
        seconds: STUCK_AFTER_SECONDS,
      })
      .getMany();

    for (const video of videos) {
      await this.producer.publish(video.id);
    }
  }
}
