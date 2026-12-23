# Resume Analyzer

A web page where you upload your resume PDF and see what an applicant tracking system (ATS) would see: what the PDF looks like once it has been uploaded and parsed.

This repo is public. Never commit real resumes or other personal data; use synthetic PDFs as test fixtures.

## Commands

Install with `npm ci`, and once with `npx playwright install chromium`.

- `npm run lint`
- `npm run typecheck`
- `npm run build`
- `npm test`: builds, then runs every test. After a build, `npm run test:only -- tests/<file>` runs one file; it tests the last build, so rebuild after changing the app.
- `npm run test:image`: builds the Docker image, runs the tests tagged `@image` against it, then starts it again with a fake inbox to sign in and upload.

`npm run lint` and `npm run typecheck` can run together. Don't run two builds in one checkout at once: `npm test` includes one.

## Conventions

- Next.js 16 differs from older versions. Its docs are in `node_modules/next/dist/docs/`.
- The app lives under `/resumeanalyzer`. `next/link` and redirects add that path themselves; `fetch`, plain `<a>` and `<img>` don't.
- The content security policy in `proxy.ts` blocks inline `style` attributes, inline event handlers and other hosts.
- Browser tests import `test` from `tests/support/test.ts`, which gives each worker its own app. A test that needs different settings calls `startApp({ SETTING: "value" })` itself. Tag a test `@image` only if it needs nothing but a plain running app.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on `CrimsonCowLabs/resume-analyzer`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage roles, each label named after its role. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
