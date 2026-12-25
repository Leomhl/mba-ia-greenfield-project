const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

export const MAX_VIDEO_SIZE_BYTES = 10 * GIB;

/** Limits of S3 for every part except the last one. */
export const MIN_UPLOAD_PART_SIZE_BYTES = 5 * MIB;
export const MAX_UPLOAD_PART_SIZE_BYTES = 5 * GIB;

export const MAX_PARTS_PER_SIGN_REQUEST = 100;
export const UPLOAD_PART_URL_TTL_SECONDS = 60 * 60;
export const PLAYBACK_URL_TTL_SECONDS = 6 * 60 * 60;

export const TITLE_MAX_LENGTH = 100;

export const VIDEO_CONTENT_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/x-msvideo',
] as const;
