import { registerAs } from '@nestjs/config';

export default registerAs('videos', () => ({
  uploadPartSizeBytes: parseInt(
    process.env.VIDEO_UPLOAD_PART_SIZE_BYTES || '67108864',
    10,
  ),
}));
