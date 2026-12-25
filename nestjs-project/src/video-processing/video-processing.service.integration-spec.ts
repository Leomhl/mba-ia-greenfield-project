import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { Channel } from '../channels/entities/channel.entity';
import { configModuleOptions } from '../config/config-module.options';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import {
  cleanAllTables,
  createTestDataSource,
} from '../test/create-test-data-source';
import { generateMp4 } from '../test/generate-media';
import { createUserWithChannel, createVideo } from '../test/video-factory';
import { User } from '../users/entities/user.entity';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { FfmpegService } from './ffmpeg.service';
import { UnprocessableVideoError } from './video-processing.errors';
import { VideoProcessingService } from './video-processing.service';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

// Without the processor: the queue is only observed here.
describe('VideoProcessingService (integration)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let queue: Queue;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channelId: string;
  let mp4: Buffer;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot(configModuleOptions),
        TypeOrmModule.forRoot(createTestDataSource(ALL_ENTITIES).options),
        TypeOrmModule.forFeature([Video]),
        StorageModule,
        QueueModule,
      ],
      providers: [FfmpegService, VideoProcessingService],
    }).compile();
    await module.init();

    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    mp4 = await generateMp4();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    channelId = (await createUserWithChannel(dataSource)).channel.id;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  async function createProcessingVideo(content: Buffer): Promise<Video> {
    const video = await createVideo(dataSource, channelId, {
      status: VideoStatus.PROCESSING,
      size_bytes: content.length,
    });
    await storage.putObject(video.storage_key, content, 'video/mp4');
    return video;
  }

  const reload = (id: string) => videoRepository.findOneByOrFail({ id });

  describe('processVideo', () => {
    it('saves duration, dimensions, metadata and thumbnail', async () => {
      const { id } = await createProcessingVideo(mp4);

      await service.processVideo(id);

      const video = await reload(id);
      expect(video).toMatchObject({
        status: VideoStatus.READY,
        width: 640,
        height: 360,
        metadata: { video_codec: 'h264', audio_codec: 'aac' },
        error_reason: null,
      });
      expect(video.duration_seconds).toBeCloseTo(2, 1);
      expect(await storage.getObjectSize(video.thumbnail_key!)).toBeGreaterThan(
        0,
      );
    });

    it('raises an error and keeps the status when the file is not a video', async () => {
      const { id } = await createProcessingVideo(Buffer.from('text'));

      await expect(service.processVideo(id)).rejects.toThrow(
        UnprocessableVideoError,
      );
      expect((await reload(id)).status).toBe(VideoStatus.PROCESSING);
    });

    it.each([VideoStatus.DRAFT, VideoStatus.READY, VideoStatus.ERROR])(
      'ignores a video in %s',
      async (status) => {
        const { id } = await createProcessingVideo(mp4);
        await videoRepository.update(id, { status });
        const before = await reload(id);

        await service.processVideo(id);

        expect(await reload(id)).toEqual(before);
      },
    );

    it('does not overwrite a video finished by another worker meanwhile', async () => {
      const { id } = await createProcessingVideo(mp4);
      const ffmpeg = module.get(FfmpegService);
      const captureFrame = ffmpeg.captureFrame.bind(ffmpeg);
      jest
        .spyOn(ffmpeg, 'captureFrame')
        .mockImplementationOnce(async (url, atSeconds) => {
          await service.markAsFailed(id, 'Finished by another worker');
          return captureFrame(url, atSeconds);
        });

      await service.processVideo(id);

      expect((await reload(id)).status).toBe(VideoStatus.ERROR);
    });
  });

  describe('markAsFailed', () => {
    it('saves the reason', async () => {
      const { id } = await createProcessingVideo(mp4);

      await service.markAsFailed(id, 'A reason');

      expect(await reload(id)).toMatchObject({
        status: VideoStatus.ERROR,
        error_reason: 'A reason',
      });
    });

    it('does not change a video that is ready', async () => {
      const { id } = await createProcessingVideo(mp4);
      await videoRepository.update(id, { status: VideoStatus.READY });

      await service.markAsFailed(id, 'A reason');

      expect((await reload(id)).status).toBe(VideoStatus.READY);
    });
  });

  describe('republishStuckVideos', () => {
    async function createVideoUpdatedAgo(status: VideoStatus, seconds: number) {
      const { id } = await createVideo(dataSource, channelId, { status });
      await dataSource.query(
        `UPDATE videos SET updated_at = now() - make_interval(secs => $2) WHERE id = $1`,
        [id, seconds],
      );
      return id;
    }

    it('publishes only videos left in processing for more than a minute', async () => {
      const stuck = await createVideoUpdatedAgo(VideoStatus.PROCESSING, 90);
      await createVideoUpdatedAgo(VideoStatus.PROCESSING, 10);
      await createVideoUpdatedAgo(VideoStatus.DRAFT, 90);
      await createVideoUpdatedAgo(VideoStatus.ERROR, 90);

      await service.republishStuckVideos();
      await service.republishStuckVideos();

      const jobs = await queue.getWaiting();
      expect(jobs.map((job) => job.id)).toEqual([stuck]);
    });
  });
});
