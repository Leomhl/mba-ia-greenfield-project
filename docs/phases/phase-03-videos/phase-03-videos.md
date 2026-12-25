---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/project-plan.md: "2026-12-25T18:13:26-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-25T18:38:05-03:00"
  docs/phases/phase-03-videos/context.md: "2026-12-25T18:38:05-03:00"
  docs/phases/phase-03-videos/validation.md: "2026-12-25T18:38:45-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-25T18:39:26-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-25T18:14:48-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Deliver video upload of files up to 10 GB straight to the object storage, automatic background processing (duration, metadata and thumbnail) in a separate worker, a unique URL per video, and streaming and download through that URL.

---

## Step Implementations

### SI-03.1 — Infrastructure, Configuration and Test Environment

**Description:** Add the queue and the object storage to Docker Compose, install FFmpeg in the shared image, declare the new configuration namespaces, and make the test commands safe to run with the shared services.

**Technical actions:**

1. Add to `nestjs-project/compose.yaml` the services `redis` (`redis:7.2.16-alpine`, AOF, `noeviction`) and `minio` (`pgsty/minio`, pinned tag, port 9000 published, incomplete uploads kept for 7 days), both with healthcheck, and make `nestjs-api` wait for them (`phase-03-videos/TD-01`, `phase-03-videos/TD-03`). Install `ffmpeg` in `Dockerfile.dev` (`phase-03-videos/TD-04`).
2. Install `@nestjs/bullmq@^11.0.5`, `bullmq@^6.9.2`, `ioredis@^5.11.1`, `@aws-sdk/client-s3@^3.1197.0` and `@aws-sdk/s3-request-presigner@^3.1197.0`.
3. Create `src/config/storage.config.ts`, `src/config/queue.config.ts` and `src/config/videos.config.ts` with `registerAs`; extend `src/config/env.validation.ts` and `.env.example`. The upload part size only accepts values from 5 MiB to 5 GiB, the limits of S3 (`phase-03-videos/TD-02`).
4. Create `src/test/setup-env.ts`, loaded by both Jest configurations before `dotenv/config`, which gives the tests their own queue prefix and bucket (`phase-03-videos/TD-01`).
5. Set `maxWorkers: 1` and a 30-second `testTimeout` in both Jest configurations, because the suites share one database and the acceptance command is a plain `npm test`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Environment validation | Integration | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** None

**Acceptance criteria:**

- `docker compose up -d --wait` ends with `redis` and `minio` healthy
- `ffmpeg -version` and `ffprobe -version` work inside `nestjs-api`
- Validation fails when `S3_ACCESS_KEY_ID` or `S3_SECRET_ACCESS_KEY` is missing
- Validation fails when `VIDEO_UPLOAD_PART_SIZE_BYTES` is below 5 MiB or above 5 GiB
- `npm test`, with no flags, runs the suites one at a time

---

### SI-03.2 — Object Storage Module

**Description:** Wrap the S3 API in one service that owns the bucket, the multipart upload and the presigned URLs.

**Technical actions:**

1. Create `src/storage/storage.module.ts` and `src/storage/storage.service.ts`, with one client for server operations (`S3_ENDPOINT`) and one used only to sign URLs for clients outside the network (`S3_PUBLIC_ENDPOINT`) (`phase-03-videos/TD-03`).
2. On module start, create the bucket when it does not exist.
3. Implement the multipart operations: create, sign part with exact `Content-Length`, list parts with pagination, complete, abort (`phase-03-videos/TD-02`).
4. Implement object operations: size lookup, upload of small buffers, presigned GET for outside clients (optional download name) and presigned GET for the worker (`phase-03-videos/TD-05`, `phase-03-videos/TD-08`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| StorageService | Integration | `src/storage/storage.service.integration-spec.ts` |
| StorageModule | Integration | `src/storage/storage.module.integration-spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- The bucket exists after the module starts, and starting twice raises no error
- A presigned URL carries the host of `S3_PUBLIC_ENDPOINT` and is accepted by MinIO
- A part larger or smaller than the signed length is refused by MinIO with 403
- A completed multipart upload produces an object with the sum of the part sizes
- A presigned GET with a `Range` header returns 206 and only the requested bytes

---

### SI-03.3 — Video Entity and Migration

**Description:** Create the `videos` table linked to the channel.

**Technical actions:**

1. Create `src/videos/entities/video.entity.ts` with the columns of the Data Model and the `VideoStatus` enum (`phase-03-videos/TD-06`, `phase-03-videos/TD-07`). Define `@ManyToOne` to `Channel` and `@OneToMany` on `Channel`.
2. Generate the `CreateVideos` migration with the TypeORM CLI.
3. Update the shared test helpers and the entity lists of the existing suites to include `Video`.
4. Extend the migration test to the new table, and drop the enum types in its setup: today it fails on a database that is already migrated.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Video entity | Integration | `src/videos/entities/video.entity.integration-spec.ts` |
| Migrations | Integration | `src/database/migrations.integration-spec.ts` |

**Dependencies:** SI-03.1

**Acceptance criteria:**

- `npm run migration:run` creates `videos` with its enum, unique constraint, indexes and foreign key; reverting removes them
- A second `migration:generate` finds no difference between entities and database
- A new video has status `draft`
- Two videos cannot share a `public_id`
- A video cannot be saved without an existing channel

---

### SI-03.4 — Start Upload: Draft Creation and Unique URL

**Description:** `POST /videos` pre-registers the video as a draft and opens the multipart upload.

**Technical actions:**

1. Create `src/videos/video-upload.util.ts` (number of parts and size of each one) and `src/videos/public-id.util.ts` (11 random base64url characters) (`phase-03-videos/TD-02`, `phase-03-videos/TD-07`).
2. Add `ChannelsService.findByUserId`, so that the videos module does not query channels directly.
3. Create `VideosService.startUpload`: find the channel of the user, open the multipart upload, insert the draft, retry with a new `public_id` on collision, and abort the multipart upload if the insert fails (`phase-03-videos/TD-06`).
4. Create `src/videos/dto/create-video.dto.ts`, the response DTOs, `VideosController` and `VideosModule`; register the module in `AppModule`.
5. Add the domain exceptions of the Error Catalog.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Upload part layout | Unit | `src/videos/video-upload.util.spec.ts` |
| Public id | Unit | `src/videos/public-id.util.spec.ts` |
| Domain exceptions | Unit | `src/common/filters/domain-exception.filter.spec.ts` |
| VideosService | Integration | `src/videos/videos.service.integration-spec.ts` |
| VideosController | E2E | `test/videos.e2e-spec.ts` |

**Dependencies:** SI-03.2, SI-03.3

**Acceptance criteria:**

- An authenticated request creates a row with status `draft` in the channel of the user and returns 201 with the URL, the part size and the number of parts
- A declared size of 10,737,418,240 bytes is accepted, and one byte more returns 400
- An unsupported content type returns 400 and creates no row
- Without a token the answer is 401
- Without a title, the video uses the file name without its extension
- A `public_id` collision is solved with a new value

---

### SI-03.5 — Upload Parts: Signing and Resume

**Description:** The owner gets presigned URLs in batches and can see which parts are already stored, to resume an interrupted upload.

**Technical actions:**

1. Create `VideosService.signUploadParts`, up to 100 parts per request, each URL valid for one hour and bound to the exact size of the part (`phase-03-videos/TD-02`).
2. Create `VideosService.getUploadProgress`, which lists the parts present in the storage.
3. Add the ownership check, shared by every owner route: another user receives 403.
4. Raise the rate limit of the controller to 120 requests per minute (resolution of ICC-1 in `validation.md`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| VideosService | Integration | `src/videos/videos.service.integration-spec.ts` |
| VideosController | E2E | `test/videos.e2e-spec.ts` |

**Dependencies:** SI-03.4

**Acceptance criteria:**

- The returned URLs accept a PUT with the part, with no API credentials
- After some of the parts are sent, the progress route lists exactly those parts
- A part number above the total returns 400 `VIDEO_PART_OUT_OF_RANGE`
- Another authenticated user receives 403 on both routes
- After completion both routes return 409 `VIDEO_UPLOAD_CLOSED`

---

### SI-03.6 — Complete Upload and Publish the Processing Job

**Description:** The API confirms with the storage that the file is whole, moves the video to `processing` and publishes the job.

**Technical actions:**

1. Create `src/queue/queue.module.ts` with the Redis connection, the prefix and the `video-processing` queue (`phase-03-videos/TD-01`).
2. Create `src/videos/video-processing.producer.ts`, which adds the job with the video id as `jobId`, three attempts and exponential backoff (`phase-03-videos/TD-06`).
3. Create `VideosService.completeUpload`: check number and size of the stored parts, complete the multipart upload, check the final object size, update `draft` to `processing` conditionally and publish the job (`phase-03-videos/TD-02`, `phase-03-videos/TD-06`).
4. Make the call repeatable: if the storage already completed the upload but the database did not change, the next call finishes the work.
5. If the publish fails, log it and keep the video in `processing`; the reconciliation of SI-03.8 publishes it later.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Video processing producer | Integration | `src/videos/video-processing.producer.integration-spec.ts` |
| VideosService | Integration | `src/videos/videos.service.integration-spec.ts` |
| VideosModule | Integration | `src/videos/videos.module.integration-spec.ts` |
| VideosController | E2E | `test/videos.e2e-spec.ts` |

**Dependencies:** SI-03.5

**Acceptance criteria:**

- With every part stored, the answer is 202, the row is `processing` and one job exists in the queue
- With a missing part, the answer is 409 `VIDEO_UPLOAD_INCOMPLETE` and the video stays `draft`
- Calling it twice returns 202 both times and leaves one job
- An upload discarded by the storage returns 410 `VIDEO_UPLOAD_EXPIRED`
- With the queue down, the answer is 202 and the row is `processing`

---

### SI-03.7 — FFmpeg Service

**Description:** Isolate the calls to `ffprobe` and `ffmpeg` and the reading of their output.

**Technical actions:**

1. Create `src/video-processing/ffprobe-output.util.ts`, which turns the `ffprobe` JSON into duration, dimensions and metadata (`phase-03-videos/TD-05`).
2. Create `src/video-processing/ffmpeg.service.ts` with `probe(url)` and `captureFrame(url, seconds)`, using `execFile` with timeout and with the accepted containers and protocols restricted (`phase-03-videos/TD-05`).
3. Measure the duration from the packets when the container does not declare it.
4. Separate permanent failures (`UnprocessableVideoError`: unreadable file or no video stream) from temporary ones. Presigned URLs never reach an error message shown to the user.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| ffprobe output parsing | Unit | `src/video-processing/ffprobe-output.util.spec.ts` |
| FfmpegService | Integration | `src/video-processing/ffmpeg.service.integration-spec.ts` |

**Dependencies:** SI-03.2

**Acceptance criteria:**

- A 2-second MP4 generated by the test returns its duration, width, height and codecs
- The captured frame is a JPEG, at most 1280 pixels wide
- A WebM without duration in the header still returns its duration
- A text file and an audio-only file raise `UnprocessableVideoError`
- An unreachable address raises a common error, which allows a retry

---

### SI-03.8 — Video Processing Job, Failure Handling and Reconciliation

**Description:** Consume the job, save metadata and thumbnail, and take every video to `ready` or `error`.

**Technical actions:**

1. Create `VideoProcessingService.processVideo`: ignore videos that are not in `processing`, run `probe` and `captureFrame`, store the thumbnail and update to `ready` conditionally (`phase-03-videos/TD-05`, `phase-03-videos/TD-06`).
2. Create `VideoProcessingProcessor` on the `video-processing` queue. `UnprocessableVideoError` becomes `UnrecoverableError`, which skips the remaining attempts (`phase-03-videos/TD-01`).
3. On the `failed` event, when no attempt is left, update to `error` with a reason that is safe to show.
4. Register a scheduled job, every minute, that republishes videos in `processing` for more than one minute (`phase-03-videos/TD-06`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| VideoProcessingService | Integration | `src/video-processing/video-processing.service.integration-spec.ts` |
| VideoProcessingProcessor | Integration | `src/video-processing/video-processing.processor.integration-spec.ts` |

**Dependencies:** SI-03.6, SI-03.7

**Acceptance criteria:**

- A valid video ends as `ready`, with duration, dimensions, metadata and a thumbnail present in the storage
- A file that is not a video ends as `error` with a reason, after a single attempt
- A temporary failure is tried again, and the video ends as `ready` when a later attempt succeeds
- A failure that persists ends as `error` after three attempts
- Processing the same video twice does not change a video that is already `ready`
- A video in `processing` with no job in the queue is published again

---

### SI-03.9 — Worker Entrypoint and Container

**Description:** Run the processing in its own container, started with the rest of the stack.

**Technical actions:**

1. Extract the TypeORM options of `AppModule` to `src/database/typeorm-options.ts`, so that API and worker share the connection settings.
2. Create `src/worker.module.ts` and `src/worker.ts`, a Nest application context without HTTP and with shutdown hooks (`phase-03-videos/TD-04`).
3. Add the `start:worker` script and the `video-worker` service in `compose.yaml`, which waits for the installation of the dependencies and restarts on failure (`phase-03-videos/TD-04`).

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| WorkerModule | Integration | `src/worker.module.integration-spec.ts` |

**Dependencies:** SI-03.8

**Acceptance criteria:**

- `docker compose up -d` starts `video-worker` with the other services
- On a clone without `node_modules`, the worker waits and starts by itself after `npm install`
- The API process has no consumer registered for the queue
- With API and worker running, a video uploaded through the API reaches `ready` with no manual step

---

### SI-03.10 — Status, Video Page Data, Streaming, Download and Thumbnail

**Description:** Expose the processing status to the owner and the finished video to everyone.

**Technical actions:**

1. Create `GET /videos/:publicId/status` for the owner, with the reason of the failure when there is one (`phase-03-videos/TD-06`).
2. Create `GET /videos/:publicId`, public, only for `ready` videos (`phase-03-videos/TD-07`, resolution of AMB-2 in `validation.md`).
3. Create `GET /videos/:publicId/stream`, `/download` and `/thumbnail`, public, which answer 302 to a presigned URL, with `Cache-Control: no-store` (`phase-03-videos/TD-08`).
4. Remove the rate limit from the public read routes with `@SkipThrottle()`.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| VideosService | Integration | `src/videos/videos.service.integration-spec.ts` |
| Content disposition | Unit | `src/storage/content-disposition.util.spec.ts` |
| VideosController | E2E | `test/videos.e2e-spec.ts` |
| Upload to playback flow | E2E | `test/video-processing.e2e-spec.ts` |

**Dependencies:** SI-03.6, SI-03.9

**Acceptance criteria:**

- Following the stream route with `Range: bytes=0-99` returns 206 with 100 bytes and `Content-Range`
- The download route delivers the whole file as an attachment with the original name, including accented names
- The thumbnail route delivers a JPEG
- On a video that is not `ready`, the four public routes return 404
- The owner reads `draft`, `processing`, `ready` and `error` in the status route; another user receives 403
- More than ten requests in one minute to the stream route are not blocked

---

### SI-03.11 — API Contract and Project Documentation

**Description:** Publish the new contract and describe the phase as it was built.

**Technical actions:**

1. Export `openapi.json` with the videos routes (`openapi-docs-nestjs/TD-02`) and cover them in the export test. The copy in `next-frontend/` is not touched, because the frontend is out of scope.
2. Add the videos requests to `api.http`.
3. Update `CLAUDE.md` and `nestjs-project/CLAUDE.md` with the videos module, the endpoints, the queue, the worker and the storage.
4. Replace `TBD` with the chosen queue in `docs/diagrams/software-arch.mermaid` and correct the relation between frontend and storage for uploads.

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| OpenAPI export | Integration | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.10

**Acceptance criteria:**

- `openapi.json` contains the nine videos operations, and the protected ones declare `access-token`
- Every file, service, variable and command cited in both `CLAUDE.md` files exists in the repository
- No document still calls the queue "TBD"

---

## Technical Specifications

### Data Model

#### Video

Table `videos`, entity `src/videos/entities/video.entity.ts` (SI-03.3).

| Column | Type | Constraints | Description |
|--------|------|-------------|-------------|
| id | uuid | PK, generated | Internal identifier, also used as job id and in the storage keys |
| public_id | varchar(11) | unique, not null | Identifier in the public URL |
| channel_id | uuid | FK → channels.id, not null, indexed | Owner |
| title | varchar(100) | not null | Informed title, or the file name without extension |
| status | enum `videos_status_enum` | not null, default `draft` | `draft`, `processing`, `ready`, `error` |
| original_filename | varchar(255) | not null | Name used in the download |
| content_type | varchar(100) | not null | Declared MIME type, from the accepted list |
| size_bytes | bigint | not null | Declared size, confirmed on completion |
| storage_key | varchar(255) | not null | `videos/<id>/source` |
| upload_id | varchar(1024) | not null, `select: false` | Multipart upload identifier in the storage |
| upload_part_size_bytes | bigint | not null | Part size used by this upload |
| thumbnail_key | varchar(255) | nullable | `videos/<id>/thumbnail.jpg` |
| duration_seconds | double precision | nullable | Filled by the worker |
| width | integer | nullable | Filled by the worker |
| height | integer | nullable | Filled by the worker |
| metadata | jsonb | nullable | `container`, `video_codec`, `audio_codec`, `frame_rate`, `bit_rate` |
| error_reason | varchar(255) | nullable | Reason shown to the owner when status is `error` |
| created_at | timestamp | not null, default now() | |
| updated_at | timestamp | not null, default now() | Also marks when the current status began |

**Relations:** `Video` N:1 `Channel` (`channel_id`); `Channel` 1:N `Video`.

**Indexes:** unique on `public_id`; `channel_id`; partial on `updated_at` where `status = 'processing'`, for the reconciliation.

**Status transitions:** `draft → processing` (upload completed), `processing → ready` (processed), `processing → error` (permanent failure or attempts exhausted). `ready` and `error` are final in this phase.

### API Contracts

Every error uses the envelope `{ statusCode, error, message }` (`phase-02-auth/TD-07`). `publicId` is the 11-character identifier.

#### POST /videos (SI-03.4)

**Request headers:**
- Authorization: Bearer access token
- Content-Type: application/json

**Request body:**
- filename: string, required — 1 to 255 characters
- content_type: string, required — `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` or `video/x-msvideo`
- size_bytes: integer, required — 1 to 10,737,418,240
- title: string, optional — 1 to 100 characters

**Response 201:**
- id: string — public identifier
- title: string
- status: string — `draft`
- url: string — address of the video
- upload.part_size_bytes: integer
- upload.total_parts: integer

**Error responses:**
- 400 VALIDATION_ERROR: when the body is invalid, including size above the limit and unsupported type
- 401: when the access token is missing or invalid
- 404 CHANNEL_NOT_FOUND: when the user has no channel

---

#### GET /videos/:publicId/upload (SI-03.5)

**Request headers:**
- Authorization: Bearer access token

**Response 200:**
- part_size_bytes: integer
- total_parts: integer
- uploaded_parts: integer[] — part numbers already stored

**Error responses:**
- 401: when the access token is missing or invalid
- 403 VIDEO_ACCESS_DENIED: when the video belongs to another channel
- 404 VIDEO_NOT_FOUND: when the video does not exist
- 409 VIDEO_UPLOAD_CLOSED: when the video is no longer a draft
- 410 VIDEO_UPLOAD_EXPIRED: when the storage discarded the incomplete upload

---

#### POST /videos/:publicId/upload/parts (SI-03.5)

**Request headers:**
- Authorization: Bearer access token
- Content-Type: application/json

**Request body:**
- part_numbers: integer[], required — 1 to 100 distinct numbers, each from 1 to total_parts

**Response 200:**
- parts[].part_number: integer
- parts[].size_bytes: integer — exact length required by the URL
- parts[].url: string — presigned PUT
- expires_at: string (ISO 8601) — one hour after the request

**Error responses:**
- 400 VALIDATION_ERROR: when the list is empty, too long or has invalid items
- 400 VIDEO_PART_OUT_OF_RANGE: when a number is above total_parts
- 401: when the access token is missing or invalid
- 403 VIDEO_ACCESS_DENIED: when the video belongs to another channel
- 404 VIDEO_NOT_FOUND: when the video does not exist
- 409 VIDEO_UPLOAD_CLOSED: when the video is no longer a draft

---

#### POST /videos/:publicId/upload/complete (SI-03.6)

**Request headers:**
- Authorization: Bearer access token

**Response 202:** same body as `GET /videos/:publicId/status`.

**Error responses:**
- 401: when the access token is missing or invalid
- 403 VIDEO_ACCESS_DENIED: when the video belongs to another channel
- 404 VIDEO_NOT_FOUND: when the video does not exist
- 409 VIDEO_UPLOAD_INCOMPLETE: when parts are missing
- 410 VIDEO_UPLOAD_EXPIRED: when the storage discarded the incomplete upload

---

#### GET /videos/:publicId/status (SI-03.10)

**Request headers:**
- Authorization: Bearer access token

**Response 200:**
- id: string
- title: string
- url: string
- status: string — `draft`, `processing`, `ready` or `error`
- error_reason: string | null
- updated_at: string (ISO 8601)

**Error responses:**
- 401: when the access token is missing or invalid
- 403 VIDEO_ACCESS_DENIED: when the video belongs to another channel
- 404 VIDEO_NOT_FOUND: when the video does not exist

---

#### GET /videos/:publicId (SI-03.10)

**Response 200:**
- id: string
- title: string
- url: string
- duration_seconds: number
- width: integer
- height: integer
- size_bytes: integer
- content_type: string
- metadata: object — `container`, `video_codec`, `audio_codec`, `frame_rate`, `bit_rate`
- stream_url, download_url, thumbnail_url: string
- channel.name, channel.nickname: string
- created_at: string (ISO 8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/stream (SI-03.10)

**Response 302:** `Location` with a presigned URL valid for six hours. The storage answers 200, or 206 when the request has `Range`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/download (SI-03.10)

**Response 302:** `Location` with a presigned URL whose answer carries `Content-Disposition: attachment` and the original file name.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

---

#### GET /videos/:publicId/thumbnail (SI-03.10)

**Response 302:** `Location` with a presigned URL of a JPEG image.

**Error responses:**
- 404 VIDEO_NOT_FOUND: when the video does not exist or is not `ready`

### Authorization Matrix

| Endpoint | Anonymous | Authenticated, not the owner | Owner of the channel |
|----------|-----------|------------------------------|----------------------|
| POST /videos | 401 | allowed, in the user's own channel | allowed |
| GET /videos/:publicId/upload | 401 | 403 | allowed |
| POST /videos/:publicId/upload/parts | 401 | 403 | allowed |
| POST /videos/:publicId/upload/complete | 401 | 403 | allowed |
| GET /videos/:publicId/status | 401 | 403 | allowed |
| GET /videos/:publicId | allowed when `ready` | allowed when `ready` | allowed when `ready` |
| GET /videos/:publicId/stream | allowed when `ready` | allowed when `ready` | allowed when `ready` |
| GET /videos/:publicId/download | allowed when `ready` | allowed when `ready` | allowed when `ready` |
| GET /videos/:publicId/thumbnail | allowed when `ready` | allowed when `ready` | allowed when `ready` |

### Error Catalog

| Code | HTTP status | Exception | When |
|------|-------------|-----------|------|
| CHANNEL_NOT_FOUND | 404 | `ChannelNotFoundException` | The authenticated user has no channel |
| VIDEO_NOT_FOUND | 404 | `VideoNotFoundException` | The video does not exist, or is not `ready` on a public route |
| VIDEO_ACCESS_DENIED | 403 | `VideoAccessDeniedException` | The video belongs to another channel |
| VIDEO_PART_OUT_OF_RANGE | 400 | `VideoPartOutOfRangeException` | A requested part is above the total |
| VIDEO_UPLOAD_CLOSED | 409 | `VideoUploadClosedException` | Upload route called on a video that is not `draft` |
| VIDEO_UPLOAD_INCOMPLETE | 409 | `VideoUploadIncompleteException` | Completion requested with parts missing |
| VIDEO_UPLOAD_EXPIRED | 410 | `VideoUploadExpiredException` | The storage discarded the incomplete upload |
| VALIDATION_ERROR | 400 | Nest `BadRequestException` | Existing code, invalid body |

Processing failures are not HTTP errors. They appear in `error_reason`:

| error_reason | When |
|--------------|------|
| `The file is not a readable video` | `ffprobe` cannot read the file |
| `The file has no video stream` | The file has only audio or other streams |
| `The video could not be processed. Please try uploading it again.` | Attempts exhausted |

### Events/Messages

Queue `video-processing` (BullMQ, prefix `QUEUE_PREFIX`).

#### process-video

**Payload:**

```json
{ "videoId": "7b0c8a52-3d1e-4c0f-9f43-0d8a1c5b6e21" }
```

**Producer:** `VideoProcessingProducer`, called by `VideosService.completeUpload` (API) and by the reconciliation (worker).

**Consumer:** `VideoProcessingProcessor` (`video-worker` container).

**Trigger:** upload completed, after the video is saved as `processing`.

**Delivery semantics:** at least once. `jobId` is the video id, so a repeated publish is ignored while the job exists. Three attempts, exponential backoff starting at `VIDEO_PROCESSING_BACKOFF_MS` (5 seconds by default). Jobs are removed when they finish or run out of attempts; the final state is in the database. A job whose worker died returns to the queue.

#### reconcile-videos

**Payload:**

```json
{}
```

**Producer:** BullMQ job scheduler `reconcile-videos`, registered when the worker starts.

**Consumer:** `VideoProcessingProcessor` (`video-worker` container).

**Trigger:** every 60 seconds.

**Delivery semantics:** one scheduled job for the whole queue, regardless of the number of workers. It publishes `process-video` for each video in `processing` for more than 60 seconds. A lost run is covered by the next one.

---

## Dependency Map

```
SI-03.1 (no deps)
├── SI-03.2
└── SI-03.3

SI-03.2 + SI-03.3
└── SI-03.4
    └── SI-03.5
        └── SI-03.6

SI-03.2
└── SI-03.7

SI-03.6 + SI-03.7
└── SI-03.8
    └── SI-03.9

SI-03.6 + SI-03.9
└── SI-03.10
    └── SI-03.11
```

Linearized implementation order: SI-03.1 → SI-03.2, SI-03.3 → SI-03.4 → SI-03.5 → SI-03.6 → SI-03.7 → SI-03.8 → SI-03.9 → SI-03.10 → SI-03.11

---

## Deliverables

- [ ] Upload of files up to 10 GB straight to the storage, with resume and without file traffic in the API
- [ ] Draft registered automatically when the upload starts
- [ ] Automatic processing in a separate worker: duration, metadata and thumbnail
- [ ] Status cycle `draft → processing → ready | error` stored in the database, with retry and reason of failure
- [ ] Unique, short and stable URL per video
- [ ] Streaming with `206 Partial Content` and download with the original file name
- [ ] Object storage, queue and worker started by `docker compose up`
- [ ] Migration that creates the `videos` table linked to `channels`
- [ ] `openapi.json`, `CLAUDE.md`, `nestjs-project/CLAUDE.md` and the architecture diagram updated
- [ ] All unit and integration tests pass (`docker compose exec nestjs-api npm test`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type check passes (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
