# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 2/11 completed

### SI-03.1 — Infrastructure, Configuration and Test Environment
- **Status:** completed
- **Tests:** 12/12 passing (env.validation.integration-spec.ts)
- **Observations:**
  - Before this SI, `dev` could not reach the Definition of Done. Docker Compose failed to read `.env.example` (`MAIL_FROM` with unquoted `<`), `npm test` without flags failed 44 of 144 tests because parallel suites shared the database, the migration test failed on a database already migrated, and lint reported 150 errors. These were fixed in `bugfix/env-example-mail-from` and `bugfix/test-and-lint-baseline`, merged into `dev`. After them: 144 unit and integration tests and 52 e2e tests passing, lint and `tsc` clean.
  - Most of the 150 lint errors came from `any` in test files (`expect.any`, supertest bodies). ESLint now turns off seven type rules for test files only. The errors in production code were fixed.

### SI-03.2 — Storage Module
- **Status:** completed
- **Tests:** 19/19 passing (storage.service.integration-spec.ts, storage.module.integration-spec.ts, content-disposition.util.spec.ts), against a real MinIO
- **Observations:**
  - The tests found an infinite loop: the SDK paginator stops when the marker is empty, but MinIO sends `"0"` in the last page of `ListParts`. The loop now also stops when `IsTruncated` is false. A test with 1001 parts covers more than one page.
