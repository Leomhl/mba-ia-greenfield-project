export const VIDEO_PROCESSING_QUEUE = 'video-processing';

export const VIDEO_PROCESSING_JOBS = {
  PROCESS_VIDEO: 'process-video',
  RECONCILE_VIDEOS: 'reconcile-videos',
} as const;

export const PROCESS_VIDEO_ATTEMPTS = 3;
export const PUBLISH_TIMEOUT_MS = 3000;

export interface ProcessVideoPayload {
  videoId: string;
}
