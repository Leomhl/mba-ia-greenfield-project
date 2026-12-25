---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-25T18:38:05-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-25T18:38:05-03:00"
  docs/project-plan.md: "2026-12-25T18:13:26-03:00"
issues:
  - id: AMB-1
    status: resolved
    summary: "\"10GB\" does not say decimal or binary, so the byte limit is undefined"
    resolved_by: phase-03-videos/TD-02
  - id: AMB-2
    status: resolved
    summary: "Who can watch a video before Phase 04 delivers visibility and publication"
    resolved_by: clarification
  - id: AMB-3
    status: resolved
    summary: "Accepted video formats are not defined"
    resolved_by: phase-03-videos/TD-05
  - id: DG-1
    status: resolved
    summary: "The official MinIO images can no longer be pulled"
    resolved_by: phase-03-videos/TD-03
  - id: DG-2
    status: resolved
    summary: "FFmpeg is missing from the image where the tests run"
    resolved_by: phase-03-videos/TD-04
  - id: DG-3
    status: resolved
    summary: "On a fresh clone the worker container starts before the dependencies are installed"
    resolved_by: phase-03-videos/TD-04
  - id: ICC-1
    status: resolved
    summary: "The global rate limit of 10 requests per minute blocks normal use of the video routes"
    resolved_by: clarification
  - id: ICC-2
    status: resolved
    summary: "The presigned URL needs a host that the \"never localhost\" rule forbids"
    resolved_by: phase-03-videos/TD-03
  - id: ICC-3
    status: resolved
    summary: "Tests share services with the live worker, which would consume their jobs"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-1
    status: resolved
    summary: "phase-03-videos/TD-01 pending — Job Queue Technology"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: "phase-03-videos/TD-02 pending — Upload Strategy for Files up to 10 GB"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: "phase-03-videos/TD-03 pending — Object Storage Organisation and Endpoints"
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: "phase-03-videos/TD-04 pending — Worker Execution Model"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: "phase-03-videos/TD-05 pending — Metadata and Thumbnail Extraction"
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: "phase-03-videos/TD-06 pending — Status Lifecycle, Retry and Failure Handling"
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: "phase-03-videos/TD-07 pending — Unique Video URL"
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: "phase-03-videos/TD-08 pending — Streaming and Download Delivery"
    resolved_by: phase-03-videos/TD-08
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._

## Resolved Issues

- **AMB-1** _(resolved_by phase-03-videos/TD-02)_ — "10GB" does not say decimal or binary, so the byte limit is undefined. The limit is 10 GiB (10,737,418,240 bytes). A file of 10 decimal gigabytes also fits, so no reading of the requirement is refused.
- **AMB-2** _(resolved_by clarification)_ — Who can watch a video before Phase 04 delivers visibility and publication. A `ready` video can be watched and downloaded by anyone who has its URL. In any other status only the channel owner sees it, through the status route; the public routes answer 404. There is no listing route in this phase, so a video is only reachable by its URL.
- **AMB-3** _(resolved_by phase-03-videos/TD-05)_ — Accepted video formats are not defined. Accepted types: MP4, QuickTime, WebM, Matroska and AVI. The draft route validates the declared type and the worker checks the real container with `ffprobe`.
- **DG-1** _(resolved_by phase-03-videos/TD-03)_ — The official MinIO images can no longer be pulled. Use `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, a maintained fork of the same server, with a pinned tag. It ships `mc`, used by the healthcheck. The code only depends on the S3 API.
- **DG-2** _(resolved_by phase-03-videos/TD-04)_ — FFmpeg is missing from the image where the tests run. `Dockerfile.dev` installs `ffmpeg`, and both services use that image.
- **DG-3** _(resolved_by phase-03-videos/TD-04)_ — On a fresh clone the worker container starts before the dependencies are installed. The worker command waits for the installation to finish and then starts. The service has a restart policy.
- **ICC-1** _(resolved_by clarification)_ — The global rate limit of 10 requests per minute blocks normal use of the video routes. The guard stays global. The videos controller raises the limit to 120 requests per minute on owner routes, and the public read routes use `@SkipThrottle()`, as `AppController` already does.
- **ICC-2** _(resolved_by phase-03-videos/TD-03)_ — The presigned URL needs a host that the "never localhost" rule forbids. `S3_ENDPOINT` follows the rule. `S3_PUBLIC_ENDPOINT` is not a connection between containers: it is the address given to clients outside the network, and it is only used to sign. The exception is written in `CLAUDE.md`.
- **ICC-3** _(resolved_by phase-03-videos/TD-01)_ — Tests share services with the live worker, which would consume their jobs. Tests use their own queue prefix and their own bucket, set in a Jest setup file. The suites also run with one Jest worker, because they share the database.
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — phase-03-videos/TD-01 pending — Job Queue Technology. Decision **A (BullMQ + Redis)**.
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — phase-03-videos/TD-02 pending — Upload Strategy for Files up to 10 GB. Decision **A (Presigned S3 multipart upload, driven by the API)**.
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — phase-03-videos/TD-03 pending — Object Storage Organisation and Endpoints. Decision **A (One private bucket, separate internal and public endpoints)**.
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — phase-03-videos/TD-04 pending — Worker Execution Model. Decision **A (Same codebase, second entrypoint, own container)**.
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — phase-03-videos/TD-05 pending — Metadata and Thumbnail Extraction. Decision **A (Call `ffprobe` and `ffmpeg` directly over a presigned URL)**.
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — phase-03-videos/TD-06 pending — Status Lifecycle, Retry and Failure Handling. Decision **A (Status column with conditional updates, queue retries and a reconciliation job)**.
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — phase-03-videos/TD-07 pending — Unique Video URL. Decision **A (Random 11-character identifier)**.
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — phase-03-videos/TD-08 pending — Streaming and Download Delivery. Decision **A (Stable API route that redirects to a presigned GET URL)**.
