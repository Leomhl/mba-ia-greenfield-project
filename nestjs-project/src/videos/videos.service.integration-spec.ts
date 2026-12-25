import { randomBytes, randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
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
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';
import videosConfig from '../config/videos.config';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { requestPresignedUrl } from '../test/request-presigned-url';
import { createUserWithChannel, createVideo } from '../test/video-factory';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from './entities/video.entity';
import * as publicIdUtil from './public-id.util';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];
const PART_SIZE = 5 * 1024 ** 2;

describe('VideosService (integration)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let queue: Queue;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let userId: string;
  let channelId: string;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [appConfig, queueConfig, storageConfig, videosConfig],
        }),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        VideosModule,
      ],
    }).compile();
    await module.init();

    service = module.get(VideosService);
    storage = module.get(StorageService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    const { user, channel } = await createUserWithChannel(dataSource);
    userId = user.id;
    channelId = channel.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  const startUpload = (sizeBytes: number) =>
    service.startUpload(userId, {
      filename: 'My trip.mp4',
      content_type: 'video/mp4',
      size_bytes: sizeBytes,
    });

  async function sendParts(id: string, content: Buffer, partNumbers: number[]) {
    const { parts } = await service.signUploadParts(userId, id, partNumbers);
    for (const part of parts) {
      const start = (part.part_number - 1) * PART_SIZE;
      const res = await requestPresignedUrl(part.url, {
        method: 'PUT',
        body: content.subarray(start, start + part.size_bytes),
      });
      expect(res.status).toBe(200);
    }
  }

  const findVideo = (publicId: string) =>
    videoRepository.findOneByOrFail({ public_id: publicId });

  describe('startUpload', () => {
    it("registers a draft in the user's channel and opens the upload", async () => {
      const result = await startUpload(PART_SIZE + 1);

      expect(result).toEqual({
        id: expect.stringMatching(/^[\w-]{11}$/),
        title: 'My trip',
        status: 'draft',
        url: `${appConfig().url}/videos/${result.id}`,
        upload: { part_size_bytes: PART_SIZE, total_parts: 2 },
      });
      const video = await findVideo(result.id);
      expect(video).toMatchObject({
        channel_id: channelId,
        status: VideoStatus.DRAFT,
        original_filename: 'My trip.mp4',
        content_type: 'video/mp4',
        size_bytes: PART_SIZE + 1,
        storage_key: `videos/${video.id}/source`,
      });
    });

    it('uses the given title', async () => {
      const result = await service.startUpload(userId, {
        filename: 'a.mp4',
        content_type: 'video/mp4',
        size_bytes: 1,
        title: 'Holidays',
      });
      expect(result.title).toBe('Holidays');
    });

    it('limits a title taken from a long file name', async () => {
      const result = await service.startUpload(userId, {
        filename: `${'é'.repeat(200)}.mp4`,
        content_type: 'video/mp4',
        size_bytes: 1,
      });
      expect(result.title).toBe('é'.repeat(100));
    });

    it('tries another public id when the first one is taken', async () => {
      const taken = await createVideo(dataSource, channelId);
      jest
        .spyOn(publicIdUtil, 'generatePublicId')
        .mockReturnValueOnce(taken.public_id);

      const result = await startUpload(1);

      expect(result.id).not.toBe(taken.public_id);
      expect(await videoRepository.count()).toBe(2);
    });

    it('aborts the multipart upload when the draft cannot be saved', async () => {
      jest
        .spyOn(publicIdUtil, 'generatePublicId')
        .mockReturnValue('x'.repeat(12));
      const abort = jest.spyOn(storage, 'abortMultipartUpload');

      await expect(startUpload(1)).rejects.toThrow(/too long/);

      const [key, uploadId] = abort.mock.calls[0];
      expect(await storage.listParts(key, uploadId)).toBeNull();
    });

    it('rejects a user without channel', async () => {
      await expect(
        service.startUpload(randomUUID(), {
          filename: 'a.mp4',
          content_type: 'video/mp4',
          size_bytes: 1,
        }),
      ).rejects.toThrow(ChannelNotFoundException);
    });
  });

  describe('signUploadParts and getUploadProgress', () => {
    it('lists the stored parts, so that the upload can resume', async () => {
      const content = randomBytes(2 * PART_SIZE + 10);
      const { id } = await startUpload(content.length);
      await sendParts(id, content, [1, 3]);

      expect(await service.getUploadProgress(userId, id)).toEqual({
        part_size_bytes: PART_SIZE,
        total_parts: 3,
        uploaded_parts: [1, 3],
      });
    });

    it('returns the exact size of each part', async () => {
      const { id } = await startUpload(2 * PART_SIZE + 10);
      const { parts, expires_at } = await service.signUploadParts(
        userId,
        id,
        [1, 2, 3],
      );

      expect(parts.map((part) => part.size_bytes)).toEqual([
        PART_SIZE,
        PART_SIZE,
        10,
      ]);
      expect(expires_at.getTime()).toBeGreaterThan(Date.now());
    });

    it('rejects a part above the total', async () => {
      const { id } = await startUpload(PART_SIZE);

      await expect(service.signUploadParts(userId, id, [1, 2])).rejects.toThrow(
        VideoPartOutOfRangeException,
      );
    });

    it('rejects a video that is no longer a draft', async () => {
      const { public_id } = await createVideo(dataSource, channelId, {
        status: VideoStatus.PROCESSING,
      });

      await expect(
        service.signUploadParts(userId, public_id, [1]),
      ).rejects.toThrow(VideoUploadClosedException);
      await expect(
        service.getUploadProgress(userId, public_id),
      ).rejects.toThrow(VideoUploadClosedException);
    });

    it('reports an upload discarded by the storage', async () => {
      const { id } = await startUpload(10);
      const video = await videoRepository
        .createQueryBuilder('video')
        .addSelect('video.upload_id')
        .getOneOrFail();
      await storage.abortMultipartUpload(video.storage_key, video.upload_id);

      await expect(service.getUploadProgress(userId, id)).rejects.toThrow(
        VideoUploadExpiredException,
      );
      await expect(service.completeUpload(userId, id)).rejects.toThrow(
        VideoUploadExpiredException,
      );
    });
  });

  describe('completeUpload', () => {
    it('assembles the file, changes the status and publishes one job', async () => {
      const content = randomBytes(PART_SIZE + 10);
      const { id } = await startUpload(content.length);
      await sendParts(id, content, [1, 2]);

      const result = await service.completeUpload(userId, id);

      expect(result).toMatchObject({ id, status: 'processing' });
      const video = await findVideo(id);
      expect(video.status).toBe(VideoStatus.PROCESSING);
      expect(await storage.getObjectSize(video.storage_key)).toBe(
        content.length,
      );
      const jobs = await queue.getWaiting();
      expect(jobs.map((job) => job.id)).toEqual([video.id]);
    });

    it('keeps the draft when a part is missing', async () => {
      const content = randomBytes(PART_SIZE + 10);
      const { id } = await startUpload(content.length);
      await sendParts(id, content, [2]);

      await expect(service.completeUpload(userId, id)).rejects.toThrow(
        VideoUploadIncompleteException,
      );
      expect((await findVideo(id)).status).toBe(VideoStatus.DRAFT);
      expect(await queue.getWaitingCount()).toBe(0);
    });

    it('can be repeated, even at the same time, with a single job', async () => {
      const { id } = await startUpload(10);
      await sendParts(id, randomBytes(10), [1]);

      const results = await Promise.all([
        service.completeUpload(userId, id),
        service.completeUpload(userId, id),
      ]);
      results.push(await service.completeUpload(userId, id));

      expect(results.map((result) => result.status)).toEqual([
        'processing',
        'processing',
        'processing',
      ]);
      expect(await queue.getWaitingCount()).toBe(1);
    });

    it('finishes a completion interrupted before the database changed', async () => {
      const { id } = await startUpload(10);
      await sendParts(id, randomBytes(10), [1]);
      jest
        .spyOn(
          videoRepository.constructor.prototype as Repository<Video>,
          'update',
        )
        .mockRejectedValueOnce(new Error('connection lost'));
      await expect(service.completeUpload(userId, id)).rejects.toThrow(
        'connection lost',
      );
      expect((await findVideo(id)).status).toBe(VideoStatus.DRAFT);

      const result = await service.completeUpload(userId, id);

      expect(result.status).toBe('processing');
      expect(await queue.getWaitingCount()).toBe(1);
    });

    it('accepts the upload when the queue is unavailable', async () => {
      const { id } = await startUpload(10);
      await sendParts(id, randomBytes(10), [1]);
      jest
        .spyOn(module.get(VideoProcessingProducer), 'publish')
        .mockRejectedValueOnce(new Error('queue down'));

      const result = await service.completeUpload(userId, id);

      expect(result.status).toBe('processing');
      expect((await findVideo(id)).status).toBe(VideoStatus.PROCESSING);
    });
  });

  describe('access', () => {
    it('gives owner routes only to the channel owner', async () => {
      const { user: other } = await createUserWithChannel(dataSource);
      const { id } = await startUpload(10);

      for (const call of [
        () => service.getUploadProgress(other.id, id),
        () => service.signUploadParts(other.id, id, [1]),
        () => service.completeUpload(other.id, id),
        () => service.getStatus(other.id, id),
      ]) {
        await expect(call()).rejects.toThrow(VideoAccessDeniedException);
      }
    });

    it.each(['AAAAAAAAAAA', 'invalid', 'abc\0'])(
      'reports the unknown video %j as not found',
      async (publicId) => {
        await expect(service.getStatus(userId, publicId)).rejects.toThrow(
          VideoNotFoundException,
        );
        await expect(service.getReadyVideo(publicId)).rejects.toThrow(
          VideoNotFoundException,
        );
      },
    );

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.ERROR])(
      'hides a video in %s from the public routes',
      async (status) => {
        const { public_id } = await createVideo(dataSource, channelId, {
          status,
        });

        for (const call of [
          () => service.getReadyVideo(public_id),
          () => service.getStreamUrl(public_id),
          () => service.getDownloadUrl(public_id),
          () => service.getThumbnailUrl(public_id),
        ]) {
          await expect(call()).rejects.toThrow(VideoNotFoundException);
        }
      },
    );
  });

  describe('getStatus', () => {
    it('returns the reason of a failure', async () => {
      const { public_id } = await createVideo(dataSource, channelId, {
        status: VideoStatus.ERROR,
        error_reason: 'The file has no video stream',
      });

      expect(await service.getStatus(userId, public_id)).toMatchObject({
        id: public_id,
        status: 'error',
        error_reason: 'The file has no video stream',
      });
    });
  });

  describe('getReadyVideo', () => {
    it('returns the video data and its addresses, without internal fields', async () => {
      const video = await createVideo(dataSource, channelId, {
        status: VideoStatus.READY,
        duration_seconds: 2.5,
        width: 640,
        height: 360,
      });
      const result = await service.getReadyVideo(video.public_id);
      const url = `${appConfig().url}/videos/${video.public_id}`;

      expect(result).toMatchObject({
        id: video.public_id,
        url,
        duration_seconds: 2.5,
        stream_url: `${url}/stream`,
        download_url: `${url}/download`,
        thumbnail_url: `${url}/thumbnail`,
      });
      expect(JSON.stringify(result)).not.toContain(video.id);
      expect(JSON.stringify(result)).not.toContain(channelId);
    });
  });
});
