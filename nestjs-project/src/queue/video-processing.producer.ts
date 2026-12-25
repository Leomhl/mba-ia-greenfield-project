import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';
import type { ProcessVideoPayload } from './queue.constants';
import {
  PROCESS_VIDEO_ATTEMPTS,
  PUBLISH_TIMEOUT_MS,
  VIDEO_PROCESSING_JOBS,
  VIDEO_PROCESSING_QUEUE,
} from './queue.constants';

@Injectable()
export class VideoProcessingProducer {
  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoPayload>,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {}

  /**
   * Repeated calls are ignored while a job for the same video exists.
   * Rejects after a few seconds when Redis is unreachable, because the client
   * would otherwise wait for the reconnection.
   */
  async publish(videoId: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Timed out publishing to the queue')),
        PUBLISH_TIMEOUT_MS,
      );
    });

    try {
      await Promise.race([this.add(videoId), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async add(videoId: string): Promise<void> {
    await this.queue.add(
      VIDEO_PROCESSING_JOBS.PROCESS_VIDEO,
      { videoId },
      {
        jobId: videoId,
        attempts: PROCESS_VIDEO_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: this.config.videoProcessingBackoffMs,
        },
        removeOnComplete: true,
        // The reason is kept in the database. A job left in the failed set
        // would make a later publish of the same video be ignored.
        removeOnFail: true,
      },
    );
  }
}
