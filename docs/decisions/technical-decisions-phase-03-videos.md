---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-25
scope_description: "Backend foundation for video upload and processing: job queue technology, direct-to-storage multipart upload with an enforced 10 GB limit, object storage organisation and endpoints, worker execution model, metadata and thumbnail extraction, status lifecycle with failure handling, unique video URL, and streaming/download delivery."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers the videos module (upload, status, streaming, download), the object storage and queue integrations, and the video worker, plus the new Docker Compose services.
- `next-frontend/` — No open decision in this document. The assignment that drives this phase restricts it to the backend, and every Phase 03 capability in `docs/project-plan.md` is an API, worker or infrastructure capability. The player and the upload screens belong to later phases.

_Fixed inputs (not open decisions):_ the object storage is S3-compatible, MinIO locally and S3 in production (`docs/diagrams/software-arch.mermaid`, `docs/project-plan.md`). The worker is a separate container that uses FFmpeg (same diagram). This document decides how both are used.

---

## TD-01: Job Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram leaves the Message Queue as `TBD`. The API must hand a finished upload to a worker in another container, with retries, backoff, protection against duplicate jobs and recovery when a worker dies. Volume is low (one job per uploaded video) and each job is short, because no transcoding is planned. The backend is NestJS 11 with PostgreSQL 17 and has no broker yet.

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Jobs are stored in Redis. The API adds a job with a custom `jobId`; the worker consumes it through a `@Processor` class. Retry, exponential backoff, stalled-job detection and job schedulers are built in. The NestJS documentation covers it in the Queues chapter.
- **Pros:** First-party NestJS module with DI, `attempts` and `backoff` per job. An existing `jobId` is ignored on a second `add`, which gives deduplication for free. Stalled jobs return to the queue when a worker crashes. Key `prefix` isolates environments, including tests.
- **Cons:** Adds a Redis container that needs AOF persistence and the `noeviction` policy. A job is not written in the same transaction as the database row, so the publish step needs a recovery path.

### Option B: RabbitMQ (`@nestjs/microservices` + `amqplib`)
- A dedicated AMQP broker. The API publishes a message and the worker acknowledges it after processing.
- **Pros:** Mature broker with routing, acknowledgements and dead-letter exchanges. Language-agnostic, useful if the worker were not written in Node.
- **Cons:** Delayed retry with backoff has to be assembled from dead-letter exchanges and TTL queues. No deduplication by job id. The consumer acknowledgement timeout must be tuned for long jobs. More concepts and configuration than one queue justifies.

### Option C: pg-boss (PostgreSQL)
- Jobs live in PostgreSQL tables and workers claim them with `SKIP LOCKED`.
- **Pros:** No new infrastructure. A job can be created in the same transaction that changes the video status, which removes the lost-publish problem. Automatic retries with exponential backoff.
- **Cons:** No official NestJS module. The library manages its own schema outside the TypeORM migrations of the project. Polling adds load to the main database. The queue disappears as a separate container, while the target architecture has one.

**Recommendation:** **Option A (BullMQ + Redis)** — It is the only option that brings retry, backoff, deduplication and crash recovery ready to use with a first-party NestJS module, and it keeps the queue as its own container, as the diagram draws it. Its one real weakness, the publish outside the database transaction, is handled in TD-06 with a periodic reconciliation. The Redis cost is one small container.

**Decision:** A (BullMQ + Redis)

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.9.2`, `ioredis@^5.11.1`

**Note:** `ioredis` is declared by the project because BullMQ 6 turned it into an optional peer dependency. Queue keys carry a configurable prefix (`QUEUE_PREFIX`), so the tests never share a queue with the live worker.

---

## TD-02: Upload Strategy for Files up to 10 GB

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** A 10 GB file cannot pass through the API. S3 limits a single PUT to 5 GB, and a multipart upload to 10,000 parts of 5 MiB to 5 GiB each (the last one may be smaller). The plan also asks for uploads that resume after a connection failure. The limit has to hold against a client that lies about the size, not only against an honest one.

**Options:**

### Option A: Presigned S3 multipart upload, driven by the API
- `POST /videos` creates the draft and opens the multipart upload. The client asks the API for presigned `UploadPart` URLs in batches and sends each part straight to the storage. The API then asks the storage which parts arrived, completes the upload and publishes the job. Each URL is signed with the exact `Content-Length` of its part.
- **Pros:** File bytes never touch the API. Parts can be sent in parallel and retried one by one. Resuming means listing the parts already stored and sending the rest. The size is enforced by the storage itself: an experiment with MinIO on 2026-12-25 returned `403 SignatureDoesNotMatch` for a part larger or smaller than the signed length and `411` without `Content-Length`.
- **Cons:** The client has to split the file. The API gains a small protocol (sign, status, complete) instead of one endpoint.

### Option B: Single presigned PUT
- The API returns one presigned `PutObject` URL.
- **Pros:** The simplest contract for the client.
- **Cons:** S3 rejects a single PUT above 5 GB, so 10 GB is impossible. A dropped connection restarts the file from zero.

### Option C: Resumable upload through a tus server
- A tus server receives chunks over HTTP and writes them to S3 as multipart parts.
- **Pros:** Open protocol with ready-made clients and resume support.
- **Cons:** Every byte goes through a Node process, in the API or in another service to be operated. That is the load this capability asks to avoid.

**Recommendation:** **Option A (presigned multipart driven by the API)** — It is the only option that reaches 10 GB with no file traffic in the API and with resume. The limit is 10 GiB (10,737,418,240 bytes) and is applied three times: the declared size is validated when the draft is created, each part URL only accepts its exact length, and completion checks the stored parts and the final object size. The part size is configurable, 64 MiB by default (160 parts for the largest file), and is stored per video so that a configuration change does not break uploads in progress.

**Decision:** A (Presigned S3 multipart upload, driven by the API)

**Libraries:** `@aws-sdk/client-s3@^3.1197.0`, `@aws-sdk/s3-request-presigner@^3.1197.0`

**Note:** "10GB" is read as 10 GiB, the larger reading, so a file of 10 decimal gigabytes is also accepted.

---

## TD-03: Object Storage Organisation and Endpoints

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage product is fixed (S3-compatible). What is open is the layout of buckets and keys, how private the files are, and which host goes into a presigned URL. The `host` header is part of the signature: a URL signed for `http://minio:9000` only works inside the Compose network, and replacing the host afterwards invalidates it.

**Options:**

### Option A: One private bucket, a prefix per video, separate internal and public endpoints
- Keys are `videos/<uuid>/source` and `videos/<uuid>/thumbnail.jpg`. The API and the worker talk to `S3_ENDPOINT` (`http://minio:9000`). A second client, used only to sign, is configured with `S3_PUBLIC_ENDPOINT` (`http://localhost:9000` in development).
- **Pros:** URLs work for a client outside Docker with a valid signature. All files of a video share a prefix. Nothing is publicly readable. In production both variables point to S3.
- **Cons:** Two endpoint variables to configure and explain.

### Option B: Two buckets (private videos, public thumbnails)
- Thumbnails get a public-read policy and a stable URL.
- **Pros:** Thumbnails are cacheable without signing.
- **Cons:** Exposes thumbnails of videos that Phase 04 may mark as unlisted or keep as drafts. Two buckets and a bucket policy to provision in every environment.

### Option C: One endpoint, reached through a hosts entry
- Everything uses `http://minio:9000` and each developer maps `minio` to `127.0.0.1`.
- **Pros:** A single variable.
- **Cons:** Depends on manual changes to every client machine. Fails silently for anyone who skips the step.

**Recommendation:** **Option A (one private bucket, two endpoints)** — It solves the signed-host problem in configuration, without touching client machines, and keeps every file private for the visibility rules of Phase 04. The original file name is never part of a key, so no user input reaches the storage path.

**Decision:** A (One private bucket, separate internal and public endpoints)

**Libraries:** `@aws-sdk/client-s3@^3.1197.0`, `@aws-sdk/s3-request-presigner@^3.1197.0`

**Note:** MinIO no longer distributes its community images: `minio/minio` and `quay.io/minio/minio` could not be pulled on 2026-12-25. Compose uses the maintained fork `pgsty/minio`, with a pinned tag. `S3_PUBLIC_ENDPOINT` is the only address allowed to be `localhost`, because it is meant for clients outside the Compose network.

---

## TD-04: Worker Execution Model

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The diagram shows a Video Worker container. FFmpeg uses CPU and must not compete with HTTP requests. The worker needs the `Video` entity, the storage client and the validated configuration that already exist in the backend.

**Options:**

### Option A: Same codebase, second entrypoint, own container
- `src/worker.ts` starts a Nest application context, without HTTP, from a `WorkerModule`. A `video-worker` service in Compose runs it from the same image.
- **Pros:** Reuses entities, configuration and storage code. Separate process, separate container and independent scaling. FFmpeg load never reaches the API process.
- **Cons:** API and worker share a dependency tree and are versioned together.

### Option B: Processor inside the API process
- The `@Processor` class is registered in `AppModule`.
- **Pros:** Nothing new to run.
- **Cons:** FFmpeg competes with HTTP in the same container. An API restart kills the job in progress. Contradicts the diagram.

### Option C: Separate project for the worker
- A new package with its own dependencies.
- **Pros:** Full independence, including language.
- **Cons:** Duplicates the entity, the configuration and the storage client, with the risk of drift between the two copies.

**Recommendation:** **Option A (same codebase, own container)** — It isolates the load, follows the diagram and keeps one definition of the `videos` table.

**Decision:** A (Same codebase, second entrypoint, own container)

**Libraries:** —

**Note:** FFmpeg is installed in `Dockerfile.dev`, shared by the API and the worker, because the worker tests run inside `nestjs-api`. The worker waits for `npm install` to finish on a fresh clone.

---

## TD-05: Metadata and Thumbnail Extraction

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The worker must read duration and metadata and produce one image from a file of up to 10 GB that lives in the object storage. It also handles files sent by users, which may be corrupted or crafted to make FFmpeg open other addresses.

**Options:**

### Option A: Call `ffprobe` and `ffmpeg` directly over a presigned URL
- The binaries come from the Debian package in the image and are called with `execFile`. The input is an internal presigned GET URL. FFmpeg reads only the ranges it needs. The thumbnail is written to standard output and uploaded.
- **Pros:** No 10 GB copy on the worker disk. No wrapper dependency. Arguments are passed as an array, with no shell. Timeouts, accepted containers (`-format_whitelist`) and protocols (`-protocol_whitelist`) are under our control.
- **Cons:** The JSON output of `ffprobe` has to be typed and parsed by us.

### Option B: Download the file and process it locally
- The worker streams the object to a temporary directory and runs FFmpeg on the file.
- **Pros:** Works with any container, including those that need many seeks.
- **Cons:** Up to 10 GB of disk and of internal traffic per job to read a few megabytes. Temporary files must be cleaned after a crash.

### Option C: `fluent-ffmpeg`
- A Node wrapper with a chainable API.
- **Pros:** Less argument handling.
- **Cons:** The project was archived and its npm package is marked as deprecated. It still needs the binaries.

**Recommendation:** **Option A (direct calls over a presigned URL)** — Processing time stops depending on file size in the common case and the worker needs no large disk. The frame is taken at 10% of the duration, which avoids black opening frames, and scaled to at most 1280 pixels wide. A file with no video stream or that `ffprobe` cannot read is a permanent failure (TD-06). WebM files recorded by browsers may carry no duration in the header; for those the worker reads the packets once, without decoding, to measure it.

**Decision:** A (Call `ffprobe` and `ffmpeg` directly over a presigned URL)

**Libraries:** — (system binaries `ffmpeg` and `ffprobe` from Debian 12, version 5.1)

**Note:** Accepted types: `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` and `video/x-msvideo`.

---

## TD-06: Status Lifecycle, Retry and Failure Handling

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The video goes from draft to processing to ready or error. Four failures need an answer: processing fails for a temporary reason, processing can never succeed, the same job is delivered twice, and the API changes the status but dies before publishing the job.

**Options:**

### Option A: Status column with conditional updates, queue retries and a reconciliation job
- `status` is an enum (`draft`, `processing`, `ready`, `error`). Every transition is an `UPDATE ... WHERE status = <expected>`. The job uses the video id as `jobId` and has three attempts with exponential backoff. Permanent failures skip the remaining attempts. When attempts run out the video goes to `error` with a reason. A scheduled job republishes videos that have been in `processing` for more than one minute; if their job still exists in the queue, the republish is ignored.
- **Pros:** Duplicate deliveries are harmless: the second one finds the video in another status. A lost publish heals without manual action. The database always shows the state and the reason.
- **Cons:** A lost publish waits up to about two minutes. The periodic query needs an index on `status`.

### Option B: Transactional outbox
- The API writes the status change and an event row in the same transaction. A relay reads the table and publishes.
- **Pros:** No publish is ever lost, by construction.
- **Cons:** A new table and a relay process for a single event type. The relay delivers at least once, so idempotency is still needed.

### Option C: Status only in the queue
- The API reads the job state from BullMQ.
- **Pros:** No status column to keep in sync.
- **Cons:** Finished jobs are removed from Redis, and the assignment requires the cycle in the database.

**Recommendation:** **Option A (conditional updates, retries, reconciliation)** — It covers the four failures with the tools already chosen in TD-01. The outbox gives the same final guarantee at a higher cost. `error` is final in this phase: the owner sees the reason and uploads again, as a new video.

**Decision:** A (Status column with conditional updates, queue retries and a reconciliation job)

**Libraries:** `bullmq@^6.9.2`

---

## TD-07: Unique Video URL

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a short, unique address that never changes, including when the title is edited in Phase 04. The plan lists a short and unique URL as a point of attention.

**Options:**

### Option A: Random 11-character identifier (`crypto.randomBytes`, base64url)
- 8 random bytes encoded in 11 URL-safe characters, stored in `public_id` with a unique constraint. On a collision the insert is tried again with a new value.
- **Pros:** Short, 64 bits of randomness, impossible to enumerate. No dependency. The constraint guarantees uniqueness even in the improbable collision.
- **Cons:** Not readable.

### Option B: Expose the UUID primary key
- **Pros:** Already unique, no extra column.
- **Cons:** 36 characters. Ties the public address to the internal key.

### Option C: Slug from the title
- **Pros:** Readable, better for search engines.
- **Cons:** Titles repeat, so a suffix is needed anyway. Changing the title either breaks links or needs a redirect history.

**Recommendation:** **Option A (random identifier)** — Short, stable and guaranteed by the database. The address is `GET /videos/{public_id}` and the API returns it ready to use in the `url` field. The internal UUID is not exposed.

**Decision:** A (Random 11-character identifier)

**Libraries:** —

---

## TD-08: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Players ask for byte ranges and expect `206 Partial Content`. The diagram has the frontend streaming from the Object Storage. Bucket files are private (TD-03). The original file is served, because the plan has no transcoding capability.

**Options:**

### Option A: Stable API route that redirects to a presigned GET URL
- `GET /videos/{public_id}/stream` answers `302` to a presigned URL. The storage answers the `Range` request with `206`. The download route does the same, with a signed `Content-Disposition: attachment`.
- **Pros:** No video traffic in the API. Native range support from the storage. Permission is checked on each request to the stable route. `<video src>` follows the redirect without extra code. Matches the diagram.
- **Cons:** A signed URL works until it expires, even if the video is hidden meanwhile. Command-line clients must follow redirects (`curl -L`).

### Option B: API proxy with range support
- The API forwards `Range` to the storage and pipes the response.
- **Pros:** One address and full control of each request.
- **Cons:** All playback traffic goes through Node, which moves the problem avoided in TD-02 to the reading side.

### Option C: HLS
- The worker creates segments and a playlist.
- **Pros:** Adaptive quality.
- **Cons:** Requires transcoding, which is not a capability of the plan, and multiplies the storage used. Browsers other than Safari need a player library.

**Recommendation:** **Option A (redirect to a presigned URL)** — It gives real `206` streaming with no load on the API and follows the diagram. URLs last six hours, enough for a long session, because a player keeps using the redirected address for later ranges. Browser playback depends on the codec of the original file.

**Decision:** A (Stable API route that redirects to a presigned GET URL)

**Libraries:** `@aws-sdk/s3-request-presigner@^3.1197.0`

**Note:** Until Phase 04 adds visibility, a `ready` video is available to anyone who has its URL. Any other status answers 404 on the public routes.

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|----------------|--------|
| TD-01 | Backend | Job Queue Technology | BullMQ + Redis | A (BullMQ + Redis) |
| TD-02 | Cross-layer | Upload Strategy for Files up to 10 GB | Presigned multipart driven by the API | A (Presigned S3 multipart upload, driven by the API) |
| TD-03 | Backend | Object Storage Organisation and Endpoints | One private bucket, internal and public endpoints | A (One private bucket, separate internal and public endpoints) |
| TD-04 | Backend | Worker Execution Model | Same codebase, own container | A (Same codebase, second entrypoint, own container) |
| TD-05 | Backend | Metadata and Thumbnail Extraction | Direct `ffprobe`/`ffmpeg` over a presigned URL | A (Call `ffprobe` and `ffmpeg` directly over a presigned URL) |
| TD-06 | Backend | Status Lifecycle, Retry and Failure Handling | Conditional updates, queue retries, reconciliation | A (Status column with conditional updates, queue retries and a reconciliation job) |
| TD-07 | Cross-layer | Unique Video URL | Random 11-character identifier | A (Random 11-character identifier) |
| TD-08 | Cross-layer | Streaming and Download Delivery | Redirect to a presigned URL | A (Stable API route that redirects to a presigned GET URL) |
