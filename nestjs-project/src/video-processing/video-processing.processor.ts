import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { Job, Queue, UnrecoverableError } from 'bullmq';
import type { ProcessVideoPayload } from '../queue/queue.constants';
import {
  VIDEO_PROCESSING_JOBS,
  VIDEO_PROCESSING_QUEUE,
} from '../queue/queue.constants';
import { UnprocessableVideoError } from './video-processing.errors';
import { VideoProcessingService } from './video-processing.service';

const RECONCILE_INTERVAL_MS = 60_000;
const GENERIC_FAILURE_REASON =
  'The video could not be processed. Please try uploading it again.';

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessingProcessor
  extends WorkerHost
  implements OnModuleInit
{
  private readonly logger = new Logger(VideoProcessingProcessor.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE) private readonly queue: Queue,
    private readonly videoProcessingService: VideoProcessingService,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      VIDEO_PROCESSING_JOBS.RECONCILE_VIDEOS,
      { every: RECONCILE_INTERVAL_MS },
      {
        name: VIDEO_PROCESSING_JOBS.RECONCILE_VIDEOS,
        opts: { removeOnComplete: true, removeOnFail: true },
      },
    );
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case VIDEO_PROCESSING_JOBS.PROCESS_VIDEO:
        return this.processVideo((job.data as ProcessVideoPayload).videoId);
      case VIDEO_PROCESSING_JOBS.RECONCILE_VIDEOS:
        return this.videoProcessingService.republishStuckVideos();
      default:
        throw new UnrecoverableError(`Unknown job: ${job.name}`);
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {
    this.logger.error(
      `Job ${job?.name} ${job?.id} failed (attempt ${job?.attemptsMade}): ${error.message}`,
    );
    // Only set when there is no attempt left
    if (!job?.finishedOn) return;
    if (job.name !== VIDEO_PROCESSING_JOBS.PROCESS_VIDEO) return;

    try {
      await this.videoProcessingService.markAsFailed(
        (job.data as ProcessVideoPayload).videoId,
        error instanceof PermanentFailureError
          ? error.message
          : GENERIC_FAILURE_REASON,
      );
    } catch (err) {
      // The video stays in `processing` and the reconciliation publishes it again
      this.logger.error(`Could not save the failure of job ${job.id}`, err);
    }
  }

  private async processVideo(videoId: string): Promise<void> {
    try {
      await this.videoProcessingService.processVideo(videoId);
    } catch (err) {
      if (err instanceof UnprocessableVideoError) {
        throw new PermanentFailureError(err.message);
      }
      throw err;
    }
  }
}

/** Skips the remaining attempts. Its message can be shown to the owner. */
class PermanentFailureError extends UnrecoverableError {}
