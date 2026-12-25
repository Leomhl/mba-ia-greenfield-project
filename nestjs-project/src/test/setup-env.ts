// Runs before dotenv, which does not override variables already set. The worker
// container is always running, so the tests need a queue and a bucket of their
// own: otherwise it would consume their jobs.
process.env.QUEUE_PREFIX = 'streamtube-test';
process.env.S3_BUCKET = 'streamtube-test';
// Smallest part accepted by S3, so that multipart tests stay fast.
process.env.VIDEO_UPLOAD_PART_SIZE_BYTES = String(5 * 1024 ** 2);
process.env.VIDEO_PROCESSING_BACKOFF_MS = '100';
