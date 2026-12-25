import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { VIDEO_PROCESSING_QUEUE } from '../queue/queue.constants';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { generateMp4 } from '../test/generate-media';
import { createUserWithChannel, createVideo } from '../test/video-factory';
import { waitFor } from '../test/wait-for';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { WorkerModule } from '../worker.module';
import { FfmpegService } from './ffmpeg.service';
import { VideoProcessingService } from './video-processing.service';

// The complete worker, consuming a real queue.
describe('VideoProcessingProcessor (integration)', () => {
  let module: TestingModule;
  let producer: VideoProcessingProducer;
  let storage: StorageService;
  let queue: Queue;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let mp4: Buffer;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await queue.obliterate({ force: true });
    await module.init();

    producer = module.get(VideoProcessingProducer);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    mp4 = await generateMp4();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  async function publishVideo(content: Buffer): Promise<string> {
    const { channel } = await createUserWithChannel(dataSource);
    const video = await createVideo(dataSource, channel.id, {
      status: VideoStatus.PROCESSING,
      size_bytes: content.length,
    });
    await storage.putObject(video.storage_key, content, 'video/mp4');
    await producer.publish(video.id);
    return video.id;
  }

  const waitForEnd = (id: string) =>
    waitFor(async () => {
      const video = await videoRepository.findOneByOrFail({ id });
      return video.status === VideoStatus.PROCESSING ? null : video;
    });

  it('takes a valid video to ready', async () => {
    const video = await waitForEnd(await publishVideo(mp4));

    expect(video.status).toBe(VideoStatus.READY);
    expect(video.thumbnail_key).not.toBeNull();
  });

  it('takes a file that is not a video to error after one attempt', async () => {
    const processVideo = jest.spyOn(
      module.get(VideoProcessingService),
      'processVideo',
    );

    const video = await waitForEnd(await publishVideo(Buffer.from('text')));

    expect(video).toMatchObject({
      status: VideoStatus.ERROR,
      error_reason: 'The file is not a readable video',
    });
    expect(processVideo).toHaveBeenCalledTimes(1);
  });

  it('tries again after a temporary failure', async () => {
    const probe = jest
      .spyOn(module.get(FfmpegService), 'probe')
      .mockRejectedValueOnce(new Error('connection reset'));

    const video = await waitForEnd(await publishVideo(mp4));

    expect(video).toMatchObject({
      status: VideoStatus.READY,
      error_reason: null,
    });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('gives up after three attempts, with a reason that hides the details', async () => {
    const probe = jest
      .spyOn(module.get(FfmpegService), 'probe')
      .mockRejectedValue(new Error('connect ECONNREFUSED minio:9000'));

    const video = await waitForEnd(await publishVideo(mp4));

    expect(video).toMatchObject({
      status: VideoStatus.ERROR,
      error_reason:
        'The video could not be processed. Please try uploading it again.',
    });
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it('can publish the same video again after its job failed', async () => {
    const id = await publishVideo(Buffer.from('text'));
    await waitForEnd(id);
    await waitFor(async () => ((await queue.getJob(id)) ? null : true));
    const { storage_key } = await videoRepository.findOneByOrFail({ id });
    await storage.putObject(storage_key, mp4, 'video/mp4');
    await videoRepository.update(id, { status: VideoStatus.PROCESSING });

    await producer.publish(id);

    expect((await waitForEnd(id)).status).toBe(VideoStatus.READY);
  });

  it('ignores a job of a video that does not exist', async () => {
    const id = randomUUID();
    await producer.publish(id);

    await waitFor(async () => ((await queue.getJob(id)) ? null : true));
    expect(await queue.getFailedCount()).toBe(0);
  });

  it('schedules the reconciliation once per minute', async () => {
    const schedulers = await queue.getJobSchedulers();

    expect(schedulers).toEqual([
      expect.objectContaining({ key: 'reconcile-videos', every: 60000 }),
    ]);
  });

  it('runs the reconciliation', async () => {
    const republish = jest
      .spyOn(module.get(VideoProcessingService), 'republishStuckVideos')
      .mockResolvedValue();
    await queue.add('reconcile-videos', {}, { removeOnComplete: true });

    await waitFor(() => Promise.resolve(republish.mock.calls.length || null));
  });
});
