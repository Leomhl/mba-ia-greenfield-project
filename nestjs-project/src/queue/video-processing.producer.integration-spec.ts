import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import { VIDEO_PROCESSING_QUEUE } from './queue.constants';
import { QueueModule } from './queue.module';
import { VideoProcessingProducer } from './video-processing.producer';

describe('VideoProcessingProducer (integration)', () => {
  let module: TestingModule;
  let producer: VideoProcessingProducer;
  let queue: Queue;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
        QueueModule,
      ],
    }).compile();
    await module.init();
    producer = module.get(VideoProcessingProducer);
    queue = module.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('publishes a job with retries, identified by the video', async () => {
    const videoId = randomUUID();
    await producer.publish(videoId);

    const [job] = await queue.getWaiting();
    expect(job.name).toBe('process-video');
    expect(job.id).toBe(videoId);
    expect(job.data).toEqual({ videoId });
    expect(job.opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 100 },
      removeOnComplete: true,
      removeOnFail: true,
    });
  });

  it('ignores a second publish while the job exists', async () => {
    const videoId = randomUUID();
    await producer.publish(videoId);
    await producer.publish(videoId);

    expect(await queue.getWaitingCount()).toBe(1);
  });

  it('gives up when the queue does not answer', async () => {
    // What the client does while it waits for the connection to come back
    jest.spyOn(queue, 'add').mockReturnValueOnce(new Promise(() => {}));

    await expect(producer.publish(randomUUID())).rejects.toThrow(
      'Timed out publishing to the queue',
    );
  });
});
