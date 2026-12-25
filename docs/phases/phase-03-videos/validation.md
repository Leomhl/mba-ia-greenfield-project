---
kind: phase
name: phase-03-videos
status: dirty
issue_count: 17
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-25T18:30:27-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-25T18:29:42-03:00"
  docs/project-plan.md: "2026-12-25T18:13:26-03:00"
issues:
  - id: AMB-1
    status: open
    summary: "\"10GB\" does not say decimal or binary, so the byte limit is undefined"
  - id: AMB-2
    status: open
    summary: "Who can watch a video before Phase 04 delivers visibility and publication"
  - id: AMB-3
    status: open
    summary: "Accepted video formats are not defined"
  - id: DG-1
    status: open
    summary: "The official MinIO images can no longer be pulled"
  - id: DG-2
    status: open
    summary: "FFmpeg is missing from the image where the tests run"
  - id: DG-3
    status: open
    summary: "On a fresh clone the worker container starts before the dependencies are installed"
  - id: ICC-1
    status: open
    summary: "The global rate limit of 10 requests per minute blocks normal use of the video routes"
  - id: ICC-2
    status: open
    summary: "The presigned URL needs a host that the \"never localhost\" rule forbids"
  - id: ICC-3
    status: open
    summary: "Tests share services with the live worker, which would consume their jobs"
  - id: OQ-1
    status: open
    summary: "phase-03-videos/TD-01 pending — Job Queue Technology"
  - id: OQ-2
    status: open
    summary: "phase-03-videos/TD-02 pending — Upload Strategy for Files up to 10 GB"
  - id: OQ-3
    status: open
    summary: "phase-03-videos/TD-03 pending — Object Storage Organisation and Endpoints"
  - id: OQ-4
    status: open
    summary: "phase-03-videos/TD-04 pending — Worker Execution Model"
  - id: OQ-5
    status: open
    summary: "phase-03-videos/TD-05 pending — Metadata and Thumbnail Extraction"
  - id: OQ-6
    status: open
    summary: "phase-03-videos/TD-06 pending — Status Lifecycle, Retry and Failure Handling"
  - id: OQ-7
    status: open
    summary: "phase-03-videos/TD-07 pending — Unique Video URL"
  - id: OQ-8
    status: open
    summary: "phase-03-videos/TD-08 pending — Streaming and Download Delivery"
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

- **AMB-1** — The capability says "até 10GB". 10 GB is 10,000,000,000 bytes and 10 GiB is 10,737,418,240 bytes. The API needs one number for validation and error messages.
- **AMB-2** — Phase 04 owns "público ou unlisted" and "rascunho → publicação". Phase 03 must already deliver streaming and download, and the project overview says anonymous users watch freely. The access rule for this phase is not written anywhere.
- **AMB-3** — No document lists the formats the platform accepts. Without a list, the upload accepts any file and the failure only appears in the worker.

### Missing Decisions

_None._

### Dependency Gaps

- **DG-1** — `docker manifest inspect` fails for `minio/minio` ("requested access to the resource is denied") and for `quay.io/minio/minio` ("no such manifest"), checked on 2026-12-25. The upstream repository is archived. Compose needs an image that exists.
- **DG-2** — `Dockerfile.dev` installs only `procps` and `curl`. Tests run inside `nestjs-api`, and the worker tests need the real binaries.
- **DG-3** — The project directory is bind-mounted and `npm install` is run by hand after `docker compose up -d`. A worker that starts immediately finds no `node_modules` and exits.

### Inherited Constraint Conflicts

- **ICC-1** — `phase-02-auth/TD-08` registers `ThrottlerGuard` globally. A player opening a video, a client polling the status or signing parts of a large file passes 10 requests in a minute.
- **ICC-2** — The root `CLAUDE.md` requires Compose service names for every service host. A URL signed for `minio` cannot be opened by a browser on the host machine.
- **ICC-3** — Tests run against the Compose services. With the worker always running, a job published by a test could be taken by the live worker, outside the control of the test.

### Unresolved Open Questions

- **OQ-1** — `phase-03-videos/TD-01` (Job Queue Technology) has `Decision: _[pending]_`. The plan cannot be built without it.
- **OQ-2** — `phase-03-videos/TD-02` (Upload Strategy for Files up to 10 GB) has `Decision: _[pending]_`. The plan cannot be built without it.
- **OQ-3** — `phase-03-videos/TD-03` (Object Storage Organisation and Endpoints) has `Decision: _[pending]_`. The plan cannot be built without it.
- **OQ-4** — `phase-03-videos/TD-04` (Worker Execution Model) has `Decision: _[pending]_`. The plan cannot be built without it.
- **OQ-5** — `phase-03-videos/TD-05` (Metadata and Thumbnail Extraction) has `Decision: _[pending]_`. The plan cannot be built without it.
- **OQ-6** — `phase-03-videos/TD-06` (Status Lifecycle, Retry and Failure Handling) has `Decision: _[pending]_`. The plan cannot be built without it.
- **OQ-7** — `phase-03-videos/TD-07` (Unique Video URL) has `Decision: _[pending]_`. The plan cannot be built without it.
- **OQ-8** — `phase-03-videos/TD-08` (Streaming and Download Delivery) has `Decision: _[pending]_`. The plan cannot be built without it.

### UI Coverage Gaps

_None._

## Resolved Issues

_No issues resolved yet._
