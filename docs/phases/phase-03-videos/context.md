---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-25T18:13:26-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-25T18:38:05-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-25T18:14:48-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-25T18:14:48-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-25T18:14:48-03:00"
  docs/phases/phase-02-auth-frontend/context.md: "2026-12-25T18:14:48-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-25T18:13:26-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** Edição de título, descrição, categoria e thumbnail customizada; visibilidade pública ou unlisted; fluxo de publicação; painel do canal (Fase 04). Página de visualização e player (Fase 05). Telas em `next-frontend/`.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — a fase é de backend: API, worker e infraestrutura. As telas de vídeo ficam para as fases seguintes.

**Sequencing notes:** Depends on Fase 01 — Configuração Base do Projeto and Fase 02 — Cadastro, Login e Gerenciamento de Conta. A video belongs to a channel, and every user already gets one at registration.

**Neighbors (for boundary detection only):**

- **Phase 02:** Cadastro, Login e Gerenciamento de Conta (prior)
- **Phase 04:** Gerenciamento de Vídeos e Canal (next)

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | phase | Backend | Job Queue Technology | decided | A (BullMQ + Redis) | @nestjs/bullmq@^11.0.5, bullmq@^6.9.2, ioredis@^5.11.1 |
| phase-03-videos/TD-02 | phase | Cross-layer | Upload Strategy for Files up to 10 GB | decided | A (Presigned S3 multipart upload, driven by the API) | @aws-sdk/client-s3@^3.1197.0, @aws-sdk/s3-request-presigner@^3.1197.0 |
| phase-03-videos/TD-03 | phase | Backend | Object Storage Organisation and Endpoints | decided | A (One private bucket, separate internal and public endpoints) | @aws-sdk/client-s3@^3.1197.0, @aws-sdk/s3-request-presigner@^3.1197.0 |
| phase-03-videos/TD-04 | phase | Backend | Worker Execution Model | decided | A (Same codebase, second entrypoint, own container) | — |
| phase-03-videos/TD-05 | phase | Backend | Metadata and Thumbnail Extraction | decided | A (Call `ffprobe` and `ffmpeg` directly over a presigned URL) | — (system binaries ffmpeg and ffprobe from Debian 12, version 5.1) |
| phase-03-videos/TD-06 | phase | Backend | Status Lifecycle, Retry and Failure Handling | decided | A (Status column with conditional updates, queue retries and a reconciliation job) | bullmq@^6.9.2 |
| phase-03-videos/TD-07 | phase | Cross-layer | Unique Video URL | decided | A (Random 11-character identifier) | — |
| phase-03-videos/TD-08 | phase | Cross-layer | Streaming and Download Delivery | decided | A (Stable API route that redirects to a presigned GET URL) | @aws-sdk/s3-request-presigner@^3.1197.0 |
| openapi-docs-nestjs/TD-01 | ad-hoc | Backend | OpenAPI Documentation Tooling | decided | A (@nestjs/swagger + CLI plugin) | @nestjs/swagger@^11.4.2 |
| openapi-docs-nestjs/TD-02 | ad-hoc | Cross-layer | OpenAPI Spec Artifact Strategy | decided | C (Runtime UI + openapi.json exportado) | — |
| openapi-docs-nestjs/TD-03 | ad-hoc | Backend | Production Exposure Policy for Swagger UI | decided | B (Apenas em dev/staging via env flag) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)
- openapi-docs-nestjs — `docs/decisions/technical-decisions-openapi-docs-nestjs.md` (scope_type: ad-hoc; it has no `related_phases` entry and is included because this phase adds endpoints to the OpenAPI contract)

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01, phase-03-videos/TD-04 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-06 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-05, phase-03-videos/TD-06 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-05 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-07 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-08 |
| Download do vídeo pelo usuário | phase-03-videos/TD-08 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ + Redis — It is the only option that brings retry, backoff, deduplication and crash recovery ready to use with a first-party NestJS module, and it keeps the queue as its own container, as the diagram draws it. Its one real weakness, the publish outside the database transaction, is handled in TD-06 with a periodic reconciliation. The Redis cost is one small container.

**Note:** `ioredis` is declared by the project because BullMQ 6 turned it into an optional peer dependency. Queue keys carry a configurable prefix (`QUEUE_PREFIX`), so the tests never share a queue with the live worker.

**Libraries:** `@nestjs/bullmq@^11.0.5`, `bullmq@^6.9.2`, `ioredis@^5.11.1`

### phase-03-videos/TD-02

**Recommendation:** presigned multipart driven by the API — It is the only option that reaches 10 GB with no file traffic in the API and with resume. The limit is 10 GiB (10,737,418,240 bytes) and is applied three times: the declared size is validated when the draft is created, each part URL only accepts its exact length, and completion checks the stored parts and the final object size. The part size is configurable, 64 MiB by default (160 parts for the largest file), and is stored per video so that a configuration change does not break uploads in progress.

**Note:** "10GB" is read as 10 GiB, the larger reading, so a file of 10 decimal gigabytes is also accepted.

**Libraries:** `@aws-sdk/client-s3@^3.1197.0`, `@aws-sdk/s3-request-presigner@^3.1197.0`

### phase-03-videos/TD-03

**Recommendation:** one private bucket, two endpoints — It solves the signed-host problem in configuration, without touching client machines, and keeps every file private for the visibility rules of Phase 04. The original file name is never part of a key, so no user input reaches the storage path.

**Note:** MinIO no longer distributes its community images: `minio/minio` and `quay.io/minio/minio` could not be pulled on 2026-12-25. Compose uses the maintained fork `pgsty/minio`, with a pinned tag. `S3_PUBLIC_ENDPOINT` is the only address allowed to be `localhost`, because it is meant for clients outside the Compose network.

**Libraries:** `@aws-sdk/client-s3@^3.1197.0`, `@aws-sdk/s3-request-presigner@^3.1197.0`

### phase-03-videos/TD-04

**Recommendation:** same codebase, own container — It isolates the load, follows the diagram and keeps one definition of the `videos` table.

**Note:** FFmpeg is installed in `Dockerfile.dev`, shared by the API and the worker, because the worker tests run inside `nestjs-api`. The worker waits for `npm install` to finish on a fresh clone.

**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** direct calls over a presigned URL — Processing time stops depending on file size in the common case and the worker needs no large disk. The frame is taken at 10% of the duration, which avoids black opening frames, and scaled to at most 1280 pixels wide. A file with no video stream or that `ffprobe` cannot read is a permanent failure (TD-06). WebM files recorded by browsers may carry no duration in the header; for those the worker reads the packets once, without decoding, to measure it.

**Note:** Accepted types: `video/mp4`, `video/quicktime`, `video/webm`, `video/x-matroska` and `video/x-msvideo`.

**Libraries:** — (system binaries `ffmpeg` and `ffprobe` from Debian 12, version 5.1)

### phase-03-videos/TD-06

**Recommendation:** conditional updates, retries, reconciliation — It covers the four failures with the tools already chosen in TD-01. The outbox gives the same final guarantee at a higher cost. `error` is final in this phase: the owner sees the reason and uploads again, as a new video.

**Libraries:** `bullmq@^6.9.2`

### phase-03-videos/TD-07

**Recommendation:** random identifier — Short, stable and guaranteed by the database. The address is `GET /videos/{public_id}` and the API returns it ready to use in the `url` field. The internal UUID is not exposed.

**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** redirect to a presigned URL — It gives real `206` streaming with no load on the API and follows the diagram. URLs last six hours, enough for a long session, because a player keeps using the redirected address for later ranges. Browser playback depends on the codec of the original file.

**Note:** Until Phase 04 adds visibility, a `ready` video is available to anyone who has its URL. Any other status answers 404 on the public routes.

**Libraries:** `@aws-sdk/s3-request-presigner@^3.1197.0`

### openapi-docs-nestjs/TD-01

**Recommendation:** `@nestjs/swagger` — é a única opção que preserva as decisões anteriores (`class-validator` em TD-06 de phase-02-auth) sem re-platform; o CLI plugin com `classValidatorShim: true` aproveita os decoradores `class-validator` existentes para inferir schemas, mantendo o boilerplate baixo. Nestia tem mérito técnico real mas o custo de migração do stack de validação inviabiliza-a sem uma decisão upstream de supersede de TD-06. Manual authoring é descartado.

**Libraries:** `@nestjs/swagger@^11.4.2`

### openapi-docs-nestjs/TD-02

**Recommendation:** Ambos — o custo marginal sobre Option A é apenas um npm script (~15 linhas) e o benefício é uma fundação correta para futura integração FE (codegen offline) sem perder a UI interativa que dev/QA usam. Option B sozinho pune a experiência de desenvolvimento em dev/local; Option A sozinho compromete o pipeline de codegen futuro. Combinar é dominante.

**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Apenas em dev/staging — alinha com a postura defensiva já estabelecida em phase 02 e não compromete consumidores legítimos (o `openapi.json` commitado em TD-02 cumpre o papel de "spec consultável fora da UI"). Re-abrir como Option A ou C é trivial no futuro se um caso de uso de API pública aparecer.

**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, zero custom wiring, native string-to-number coercion.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — Clear file boundaries per domain, typed injection via `ConfigType<typeof xxxConfig>`, natural scalability. The `registerAs()` factory is dual-purpose: DI token + plain importable function.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — `data-source.ts` imports the factory, calls `dotenv.config()`, then calls the factory. Zero duplication, minimal code, no extra abstraction.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-01

**Recommendation:** Argon2id — For a greenfield project in 2026, Argon2id is the OWASP-recommended choice. The native build dependency is a one-time Docker setup cost. The project has no legacy constraints favoring bcrypt. OWASP minimum: 19MiB memory, 2 iterations.

**Libraries:** `argon2@^0.41.x`

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport) — The project plan includes only email/password auth for now, but the plugin architecture costs little and future phases may add social login. Aligns with official NestJS docs, making onboarding and maintenance easier.

**Note:** Decision deliberately diverged from the Recommendation during implementation — custom guards were preferred over `@nestjs/passport` to keep the dependency surface smaller; social login is not on the near-term roadmap, so the plugin-architecture benefit did not justify the extra abstraction layer.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-03

**Recommendation:** Option A (Refresh Token Rotation) — Provides the strongest security model with automatic theft detection. The DB write overhead is acceptable for a video platform (auth refresh is infrequent vs. video operations). PostgreSQL is already in the stack, so no new infrastructure needed. Race conditions can be mitigated with a short grace period for the old token.

**Libraries:** —

### phase-02-auth/TD-04

**Recommendation:** Option B (Random Opaque Tokens in DB) — Revocability is important: when a user requests a new password reset, previous tokens should be invalidated. The DB table is trivial to implement, and the tokens table can also serve future needs (e.g., API keys). Keeps email tokens decoupled from the JWT auth system.

**Libraries:** —

### phase-02-auth/TD-05

**Recommendation:** Option A (@nestjs-modules/mailer) — Best NestJS integration with minimal boilerplate. Supports SMTP (matching the architecture diagram), works with MailHog/Mailpit for local development without external dependencies, and scales to any SMTP provider in production. Template engine support (Handlebars) simplifies email formatting. No vendor lock-in.

**Libraries:** `@nestjs-modules/mailer@^2.x`, `handlebars@^4.x`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — This is a backend-only project (no shared schemas with frontend), so Zod's single-source-of-truth advantage is less impactful. class-validator is the documented NestJS approach, and the project already uses decorators extensively (TypeORM entities, NestJS DI). Fewer integration surprises with NestJS 11.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — Provides machine-readable error codes that the Next.js frontend can switch on, without the overhead of RFC 9457's URI-based type system. The project is single-consumer (first-party frontend), so a simple `{ statusCode, error, message }` format with domain codes balances clarity and simplicity. The custom filter cost is low — two small files.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — Native NestJS integration is decisive: the guard system allows scoping rate limiting to `AuthModule` only via module-level `APP_GUARD`, with `@SkipThrottle()` for exemptions. The project is single-instance with no distributed requirements, so in-memory storage is sufficient. Using express-rate-limit would bypass NestJS's DI and guard lifecycle for no clear benefit.

**Libraries:** `@nestjs/throttler@^6.x`

### phase-02-auth/TD-09

**Recommendation:** Option B (Opaque) — Since DB lookup is mandatory (TD-03), JWT signature adds no security value. Opaque tokens are shorter, leak no data, and are simpler to generate.

**Note:** Decision deliberately diverged from the Recommendation — JWT was kept to reuse the access-token signing/verification infrastructure (`@nestjs/jwt`), trading token size and base64-readability for a single token format across the codebase.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-10

**Recommendation:** Option A — The platform is a video sharing service with URL-based channel handles. A strict `[a-z0-9_]` allowlist is the simplest and most portable choice: no extra dependencies, no edge cases around hyphen positioning, and the `user_<random>` fallback provides a valid handle even for extreme email prefixes. Hyphens can always be added in a future iteration if user feedback justifies it.

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by a Joi schema in `src/config/env.validation.ts`, passed to `ConfigModule.forRoot({ validationSchema, validationOptions: { allowUnknown: true, abortEarly: false } })`. _(from phase 01)_
- Config is injected into modules via `ConfigType<typeof xxxConfig>` and `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function for non-DI contexts (e.g., TypeORM CLI). _(from phase 01)_
- `data-source.ts` loads `.env` via `import 'dotenv/config'` at the top, then imports `databaseConfig` and calls it as a plain function. _(from phase 01)_
- Database connection parameters (host, port, etc.) are sourced from a single `databaseConfig` factory — never duplicated between `AppModule` and `data-source.ts`. _(from phase 01)_
- `TypeOrmModule.forRootAsync` is used (not `forRoot`), with `imports: [ConfigModule]`, `inject: [databaseConfig.KEY]`, `useFactory` returning options including `autoLoadEntities: true`, `synchronize: false`. _(from phase 01)_
- Every route is protected by the global `JwtAuthGuard`; public routes opt out with `@Public()`. The user comes from `@CurrentUser()`. _(from phase 02)_
- `ThrottlerGuard` is global with 10 requests per minute per IP; exceptions use `@Throttle()` or `@SkipThrottle()`. _(from phase 02)_
- Services throw `DomainException` subclasses; the filter answers `{ statusCode, error, message }`. _(from phase 02)_
- Request DTOs use `class-validator` under a global `ValidationPipe` with `whitelist`, `forbidNonWhitelisted` and `transform`. _(from phase 02)_
- Entities use a uuid primary key, snake_case columns and timestamps; migrations are generated by the TypeORM CLI. _(from phase 02)_
- Retry on unique violation checks the PostgreSQL code `23505` and the column name (see `ChannelsService`). _(from phase 02)_
- Integration and e2e tests run against the real services of Docker Compose, serially. _(from phase 02)_

## Inherited Deferred Capabilities

| Capability | Status | Origin phase | Rationale |
|-----------|--------|--------------|-----------|
| Telas de frontend | deferred | phase-01-configuracao-base | `next-frontend/` was not initialized in that phase; UI surfaces start in a later phase. |
| Confirmação de conta via e-mail com link de ativação (tela) | deferred | phase-02-auth-frontend | UI landing screen de-scoped; the backend side is done. |
| Logout (botão) | deferred | phase-02-auth-frontend | The button lives in the authenticated chrome, typically Phase 04. |
| Recuperação de senha (tela de nova senha) | deferred | phase-02-auth-frontend | Destination screen absent from Figma. |

## Non-UI / Deferred Capabilities

_None._ Every capability of this phase is backend work and is covered above. `## UI Inventory` is omitted for the same reason: the UI scope detection only matches the substring "ui" inside "arquivos", a false positive.

## Testing Requirements

Refer to the `testing-guide-nestjs-project` Skill for layer requirements per artifact type in `nestjs-project/`. This phase adds external services, and the assignment asks not to mock what Docker Compose can run: storage, queue and FFmpeg are exercised for real in integration and e2e tests, where the guide would accept a local adapter. Pure functions (part layout, identifiers, FFmpeg output parsing) get unit tests.
