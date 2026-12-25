# CLAUDE.md

## Environment Startup Verification

**Default behavior:** starting the environment means starting **only infrastructure services** (database, mail, storage, queue, video worker) — **never** start the NestJS application server unless the user explicitly asks to run/serve the project (e.g., "rode o projeto", "suba o servidor", "run the app").

After starting infrastructure, always confirm the containers are up before proceeding:

```bash
docker compose ps   # all services must show status "running"
```

Then verify each infrastructure service is actually ready to accept connections — not just running:

- **PostgreSQL:** `docker compose exec db pg_isready -U streamtube` — expect `accepting connections`
- **Redis:** `docker compose exec redis redis-cli ping` — expect `PONG`
- **MinIO:** `docker compose exec minio mc ready local` — expect `The cluster 'local' is ready`
- **Video worker:** `docker compose logs video-worker` — prints `Waiting for npm install` until the dependencies exist, then starts by itself

Only start the NestJS dev server (`npm run start:dev`) when the user **explicitly** asks to run the application — never as part of "start the environment".

## Development Environment

This project runs inside Docker. Always use the container for development:

```bash
# Start containers
docker compose up -d

# Install dependencies (first time only)
docker compose exec nestjs-api npm install

# Run the dev server (watch mode)
docker compose exec nestjs-api npm run start:dev
```

Services:
- `nestjs-api` — NestJS API, port `3000`
- `db` — PostgreSQL 17, port `5432`, database `streamtube`, user/password `streamtube`
- `mailpit` — captured e-mails, web UI on port `8025`
- `redis` — queue (BullMQ), reachable only inside the Compose network
- `minio` — object storage (S3 API), port `9000`, bucket `streamtube` created on the first start of the API or the worker
- `video-worker` — consumes the queue and runs FFmpeg; same image and code as the API, no port

The worker has no watch mode. After changing code it uses, run `docker compose restart video-worker`.

All verification and teardown commands run on the **host machine**:

```bash
# Verify NestJS is running (expect 200 + "Hello World!")
curl http://localhost:3000

# Verify PostgreSQL is ready (runs inside the db container)
docker compose exec db pg_isready -U streamtube

# Check container logs
docker compose logs nestjs-api
docker compose logs db
docker compose logs video-worker

# Tear down the entire environment
docker compose down
```

## Commands

**Strict rule:** every `npm`, `npx`, `node`, `tsc`, and test command runs **inside the container**, never on the host. Running on the host causes env-var divergence (`DB_HOST` resolves to `localhost` instead of the Compose service), uses a different Node version, and produces results that do not reflect what runs in CI/prod.

### Container-only commands (always prefix with `docker compose exec nestjs-api`)

```bash
npm run start:dev                        # Dev server with hot-reload
npm run build                            # Compile to dist/
npm run start:prod                       # Run compiled build
npm run start:worker                     # Video worker (the video-worker container already runs it)
npm run migration:run                    # Apply pending migrations
npm run openapi:export                   # Regenerate openapi.json

npm test                                 # Unit and integration tests
npm run test:watch                       # Unit tests in watch mode
npm run test:cov                         # Coverage report
npm run test:e2e                         # End-to-end tests

npx tsc --noEmit                         # Type-check (required before declaring a task done)
npm run lint                             # ESLint with auto-fix
npm run format                           # Prettier formatting
```

### Host-only commands (Docker / connectivity probes)

```bash
docker compose ps
docker compose logs nestjs-api
docker compose exec db pg_isready -U streamtube
curl http://localhost:3000
```

### Test execution

Integration and e2e suites share a single test database, so they run one at a time. Both Jest configurations set `maxWorkers: 1`; no flag is needed:

```bash
docker compose exec nestjs-api npm test
docker compose exec nestjs-api npm run test:e2e
```

Parallel execution causes FK violations, deadlocks, and cross-suite contamination because suites truncate or seed shared tables concurrently.

During active development, run only the tests related to the file being changed (`npm test -- path/to/file.spec.ts`). Before declaring a task done, run the full suite — see the global `CLAUDE.md` → "Definition of Done (Technical)".

## Long-running Processes

Commands that never exit (dev server, watch modes) must be run in background in the Bash tool — otherwise the agent blocks indefinitely waiting for the process to return.

This applies to: `start:dev`, `start:prod`, `test:watch`, and any other persistent process.

## Test Type Selection

Choose the suffix by what the test really does, not by where the code under test lives. The suffix is a contract that drives Jest config (`testRegex`, parallelism), CI steps, and reader expectations.

| Suffix                  | Purpose                                                              | DB / external I/O | Location                     |
|-------------------------|----------------------------------------------------------------------|-------------------|------------------------------|
| `*.spec.ts`             | **Unit** — pure logic, all collaborators mocked                      | Forbidden         | Next to the source file      |
| `*.integration-spec.ts` | **Integration** — exercises real DB, real repositories, real modules | Required          | Next to the source file      |
| `*.e2e-spec.ts`         | **End-to-end** — full HTTP cycle via `supertest`                     | Required          | `nestjs-project/test/`       |

A test that constructs a `TypeOrmModule.forRoot`, opens a connection, or hits the `db` service **must** be `*.integration-spec.ts`, never `*.spec.ts`. A test that boots the full Nest application and makes HTTP calls **must** be `*.e2e-spec.ts`.

Conventions for **how to write** each kind of test (mocking patterns, AAA structure, override strategies for global guards, etc.) live in `.claude/rules/nestjs-testing.md` and load when you edit a test file.

## Jest Configuration

These settings are required in `package.json` (jest config) and `test/jest-e2e.json` for the project's tests to work correctly:

- `setupFiles` runs `src/test/setup-env.ts` before `dotenv/config`. It gives the tests their own queue prefix and bucket (`streamtube-test`), so the running `video-worker` does not consume their jobs, and the smallest part size accepted by S3.
- `dotenv/config` in `setupFiles` — without this, `.env` is not loaded inside the Jest process. `DB_HOST`, `JWT_SECRET`, etc. fall back to undefined or to the host's `localhost`, breaking container-to-container DNS.
- `maxWorkers: 1` — the suites share one database; parallel workers delete each other's rows.
- `testTimeout: 30000` — the suites start real modules against real services.
- `testRegex: '.*\\.(spec|integration-spec)\\.ts$'` — covers both unit (`*.spec.ts`) and integration (`*.integration-spec.ts`) suffixes.

Do not add new test-file suffixes; if a new test type is needed, update the regex deliberately.

## Environment File Conventions

`.env` is parsed by both Docker Compose and `dotenv` — values containing shell-special characters (`<`, `>`, `|`, `&`, spaces) **must be quoted** or rewritten:

```dotenv
# Wrong — the unquoted angle brackets are shell redirection syntax and break parsing
MAIL_FROM=StreamTube <noreply@streamtube.local>

# Right — quote the value
MAIL_FROM="StreamTube <noreply@streamtube.local>"
```

Whenever possible, prefer storing only the bare address in `.env` and composing display names in code (e.g., in `mail.config.ts`) so the file stays shell-safe.

## Build Assets

`tsc` (and therefore `nest build`) only emits compiled `.ts` files to `dist/`. Any non-TypeScript runtime asset — Handlebars templates (`.hbs`), JSON fixtures, static config files, etc. — must be declared in `nest-cli.json` under `compilerOptions.assets` (with `watchAssets: true` for dev). Without that, the file exists in `src/` but is missing in `dist/` and runtime fails only after build.

## Architecture

NestJS with standard module structure. Source lives in `src/`, compiled output in `dist/`.

- Each domain feature gets its own module (e.g., `UsersModule`, `VideosModule`) registered in `AppModule`
- Controllers handle HTTP routing; Services hold business logic; both are scoped to their module

## Videos

Upload, processing and playback of videos up to 10 GiB. The file never goes through the API: clients exchange it directly with the storage, through presigned URLs. Decisions and reasons are in `docs/decisions/technical-decisions-phase-03-videos.md`.

### Modules

| Module | Path | Responsibility | Loaded by |
|--------|------|----------------|-----------|
| `VideosModule` | `src/videos/` | Endpoints, upload lifecycle, `Video` entity | API |
| `StorageModule` | `src/storage/` | S3 client, multipart upload, presigned URLs | API and worker |
| `QueueModule` | `src/queue/` | Redis connection, `video-processing` queue and its producer | API and worker |
| `VideoProcessingModule` | `src/video-processing/` | Queue consumer, FFmpeg, reconciliation | worker (`src/worker.module.ts`, entrypoint `src/worker.ts`) |

### Endpoints

| Route | Access | Result |
|-------|--------|--------|
| `POST /videos` | authenticated | 201, creates the draft and opens the multipart upload |
| `GET /videos/:publicId/upload` | owner | parts already stored, to resume an upload |
| `POST /videos/:publicId/upload/parts` | owner | presigned URLs, up to 100 parts per call, valid for 1 hour |
| `POST /videos/:publicId/upload/complete` | owner | 202, assembles the file and publishes the job |
| `GET /videos/:publicId/status` | owner | current status and the reason of a failure |
| `GET /videos/:publicId` | public | data of the video |
| `GET /videos/:publicId/stream` | public | 302 to the storage, which answers `Range` with 206 |
| `GET /videos/:publicId/download` | public | 302 to the original file, as an attachment |
| `GET /videos/:publicId/thumbnail` | public | 302 to the JPEG |

"Owner" is the user of the channel that has the video; another user receives 403. The public routes answer 404 while the video is not `ready`.

### Status cycle

`draft` (upload open) → `processing` (file complete, job published) → `ready` or `error` (with `error_reason`).

- Every change of status is a conditional `UPDATE ... WHERE status = <previous>`. Keep it that way: it is what makes repeated requests and duplicate jobs harmless.
- The job id is the video id, so the queue holds at most one job per video. A job has three attempts with exponential backoff. `UnprocessableVideoError` (not a video, or no video stream) goes to `error` without a retry.
- Every 60 seconds the worker publishes again the videos in `processing` for more than a minute. This covers a publish lost between the database and the queue.
- `error_reason` is shown to the user. Never put URLs, paths or messages of internal errors in it.

### Storage

- `S3_ENDPOINT` is used for every call made by the API and the worker. `S3_PUBLIC_ENDPOINT` is used **only** to sign the URLs given to clients. The host is part of the signature, so it must be the address the client uses. It is the one exception to the rule of never using `localhost`.
- The bucket is private. Objects live in `videos/<video id>/source` and `videos/<video id>/thumbnail.jpg`.
- The size of each part is signed as `Content-Length`: the storage refuses a part with any other size. This, plus the check of the parts on completion, is what enforces the 10 GiB limit on the bytes that arrive, not only on the declared size.
- MinIO discards uploads without completion after 7 days (`MINIO_API_STALE_UPLOADS_EXPIRY`). Their rows stay in `draft`, and the upload routes answer 410.

### Variables

`S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `REDIS_HOST`, `REDIS_PORT`, `QUEUE_PREFIX`, `VIDEO_UPLOAD_PART_SIZE_BYTES` and `VIDEO_PROCESSING_BACKOFF_MS`. They are validated in `src/config/env.validation.ts` and have working values in `.env.example`. The limits that are not configurable are in `src/videos/videos.constants.ts`.

### Testing videos

- Use the real MinIO, Redis and FFmpeg of the environment; generate media with `src/test/generate-media.ts` instead of adding binary files.
- Inside the container the public address does not reach MinIO. Follow presigned URLs with `src/test/request-presigned-url.ts`, which connects to `S3_ENDPOINT` and keeps the signed host.

## Code Conventions

- **TypeScript:** `nodenext` module resolution, `ES2023` target, `strictNullChecks` on, `noImplicitAny` off
- **Decorators:** `emitDecoratorMetadata` + `experimentalDecorators` enabled — required for NestJS DI
- **Prettier:** single quotes, trailing commas everywhere
- **ESLint:** `no-explicit-any` allowed; `no-floating-promises` and `no-unsafe-argument` are warnings

## REST Conventions

This is a RESTful API. All endpoints must follow standard REST conventions — correct HTTP methods, proper status codes, plural resource nouns, and consistent URL structure. Details are enforced via rules on controller files.
