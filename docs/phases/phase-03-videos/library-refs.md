---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    context7_id: "/nestjs/docs.nestjs.com"
    fetched_at: "2026-12-25T18:38:44-03:00"
  bullmq:
    version: "^6.9.2"
    context7_id: "/taskforcesh/bullmq/v6.3.11"
    fetched_at: "2026-12-25T18:38:44-03:00"
  ioredis:
    version: "^5.11.1"
    context7_id: "/redis/ioredis/v5.11.1"
    fetched_at: "2026-12-25T18:38:44-03:00"
  "@aws-sdk/client-s3":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-25T18:38:44-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.1197.0"
    context7_id: "/aws/aws-sdk-js-v3"
    fetched_at: "2026-12-25T18:38:44-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-25T18:38:05-03:00"
---

# phase-03-videos — Library References

Distilled docs for the libraries decided in this phase.

**Source used:** Context7, through its public HTTP API (`https://context7.com/api/v1`), because the session that produced this file had no Context7 MCP tool (`.mcp.json` declares only the Postgres server). The pages of the official documentation listed in each section complete it. Behaviour that the code depends on was checked in the source of the exact versions, installed from npm.

**Version gap:** the newest BullMQ tag indexed by Context7 is v6.3.11 and the project installs 6.9.2, same major. The points used here (job ids, attempts, `UnrecoverableError`, `failed` event, job schedulers) were confirmed in the current official documentation and in the 6.9.2 source.

## @nestjs/bullmq

**Source:** [NestJS docs, Queues, tag 11.0.0](https://github.com/nestjs/docs.nestjs.com/blob/11.0.0/content/techniques/queues.md). Maps to `phase-03-videos/TD-01` and `phase-03-videos/TD-04`.

- `BullModule.forRootAsync()` sets the shared `connection`, `prefix` and `defaultJobOptions`. `BullModule.registerQueue({ name })` registers a queue, injected with `@InjectQueue(name)`.
- A consumer is a class with `@Processor(name)` that extends `WorkerHost` and implements `process(job)`. It starts consuming in every process where it is a provider, so it must stay out of `AppModule`.
- `@OnWorkerEvent('failed')` listens to events of that worker.
- `process()` receives every job of the queue. Different job names are told apart with a `switch` on `job.name`.

```typescript
@Processor('video-processing')
export class VideoProcessingProcessor extends WorkerHost {
  async process(job: Job): Promise<void> {}

  @OnWorkerEvent('failed')
  async onFailed(job: Job | undefined, error: Error): Promise<void> {}
}
```

**Version check:** `@nestjs/bullmq` 12 also exists, but it follows NestJS 12. Version 11.0.5 declares `bullmq ^6.0.0` and `@nestjs/core ^11.0.0` as peers, which matches this project. The 11.0.0 documentation still shows `job.progress()` and the `repeat` option; BullMQ 6 removed `repeat` in favour of job schedulers.

## bullmq

**Source:** [Job ids](https://docs.bullmq.io/guide/jobs/job-ids), [Retrying failing jobs](https://docs.bullmq.io/guide/retrying-failing-jobs), [Stop retrying jobs](https://docs.bullmq.io/patterns/stop-retrying-jobs), [Stalled](https://docs.bullmq.io/guide/jobs/stalled), [Going to production](https://docs.bullmq.io/guide/going-to-production), [Migrate from v5 to v6](https://docs.bullmq.io/guide/migrations/migrate-from-v5-to-v6). Maps to `phase-03-videos/TD-01` and `phase-03-videos/TD-06`.

- Adding a job with an existing `jobId` is ignored. Jobs already removed do not count as duplicates, but **failed jobs that are kept do**. That is why jobs use `removeOnFail: true`: the reason of the failure lives in the database, and a job kept in the failed set would block the reconciliation.
- A custom `jobId` cannot contain `:` and cannot be made only of digits. A uuid is valid.
- `attempts: 3` with `backoff: { type: 'exponential', delay }` waits `delay` and then twice as much.
- Throwing `UnrecoverableError` skips the remaining attempts.
- The `failed` event fires on every failed attempt. `job.finishedOn` is only set when no attempt is left (checked in `classes/job.js`, `moveToFailed`).
- A job whose worker died goes back to waiting after about 30 seconds. The processor must therefore be idempotent.
- `queue.upsertJobScheduler(id, { every }, { name })` creates or updates a repeating job. It is safe to call on every start.
- Redis needs `maxmemory-policy noeviction` and AOF persistence. The documentation suggests `enableOfflineQueue: false` for producers. The producer of this project limits the wait to 3 seconds instead, which gives the same quick failure without a second connection configuration for the worker.

## ioredis

**Source:** [BullMQ, Connections](https://docs.bullmq.io/guide/connections). Maps to `phase-03-videos/TD-01`.

- BullMQ 6 made `ioredis` an optional peer dependency. A project that uses Redis must install it.
- The code does not import it. BullMQ receives `{ host, port }` and creates the client.

## @aws-sdk/client-s3

**Source:** [Multipart upload limits](https://docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html), [Uploading objects](https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html), [SDK checksum changes](https://github.com/aws/aws-sdk-js-v3/issues/6810). Maps to `phase-03-videos/TD-02` and `phase-03-videos/TD-03`.

- Limits: parts from 5 MiB to 5 GiB (no minimum for the last one), at most 10,000 parts, 1,000 parts per `ListParts` page. A single PUT stops at 5 GB.
- `paginateListParts` walks all pages, but it stops only when the marker is empty. MinIO sends `NextPartNumberMarker: "0"` with `IsTruncated: false` in the last page, so the loop must also stop when `IsTruncated` is false (found while testing SI-03.2).
- MinIO needs `forcePathStyle: true` and an explicit `endpoint`.
- Since v3.729 the SDK adds a CRC32 checksum by default. In a presigned `UploadPart` it is computed over an empty body, because the bytes are not known at signing time. The client is created with `requestChecksumCalculation: 'WHEN_REQUIRED'` to keep it out of the URL.

## @aws-sdk/s3-request-presigner

**Source:** [Package README](https://github.com/aws/aws-sdk-js-v3/tree/main/packages/s3-request-presigner). Maps to `phase-03-videos/TD-02`, `phase-03-videos/TD-03` and `phase-03-videos/TD-08`.

- `getSignedUrl(client, command, { expiresIn })`. The host comes from the `endpoint` of the client and is part of the signature.
- With `ContentLength` in `UploadPartCommand`, the URL carries `X-Amz-SignedHeaders=content-length;host`. Experiment on 2026-12-25 with version 3.1197.0 and `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, using `curl` from outside the Docker network:

| Request | Answer |
|---------|--------|
| Body with the signed length | 200 |
| Larger body | 403 `SignatureDoesNotMatch` |
| Smaller body | 403 `SignatureDoesNotMatch` |
| `Transfer-Encoding: chunked`, no length | 411 `MissingContentLength` |

- `ResponseContentDisposition` in `GetObjectCommand` is signed as a query parameter and changes the header of the answer, which is how the download route sets the file name.

## FFmpeg (system binary, not an npm library)

**Source:** [ffprobe documentation](https://ffmpeg.org/ffprobe.html) and `ffmpeg -h full` of the Debian 12 package. Maps to `phase-03-videos/TD-05`.

- `ffprobe -v error -of json -show_format -show_streams <url>` prints the container and the streams as JSON.
- `ffmpeg -ss <seconds> -i <url> -frames:v 1 ... -f image2pipe -` with `-ss` before `-i` seeks in the input, so only the ranges around the frame are read.
- `-format_whitelist` and `-protocol_whitelist` restrict the demuxers and the protocols that an input may use. They are input options of the format context and are listed by `ffmpeg -h full`.
