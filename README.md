# Resume Analyzer

Upload your resume PDF and see it the way an applicant tracking system (ATS) does.

A resume that looks good on screen can come out scrambled once an ATS extracts its text. This project aims to show you what your PDF looks like after you upload it.

**Status:** early. You can open a Sample Analysis of a made-up resume at `/resumeanalyzer/sample`; you can sign in, but you can't upload your own yet. Follow progress in [Issues](https://github.com/CrimsonCowLabs/resume-analyzer/issues).

The app is served under the path `/resumeanalyzer`, in development as well as in production.

## Run it with Docker

You need Docker with Compose 2.24 or later. Copy the example settings and fill in the copy, which explains each one:

```sh
cp .env.example .env
```

Then start the app and open <http://localhost:3000/resumeanalyzer>:

```sh
docker compose up --build
```

| Setting                 | Default            | Meaning                                                        |
| ----------------------- | ------------------ | -------------------------------------------------------------- |
| `PUBLIC_ORIGIN`         | required           | Address visitors use, without the path                         |
| `AUTH_SECRET`           | required           | Random secret of at least 32 characters that signs cookies     |
| `RESEND_API_KEY`        | required           | Key for sending email through [Resend](https://resend.com)     |
| `EMAIL_FROM`            | required           | Sender of the app's email, on a domain verified in Resend      |
| `SIGNUPS_OPEN`          | `false`            | Whether people without an account can sign up                  |
| `LINKS_PER_EMAIL`       | `5`                | Magic links that can be requested for one email address        |
| `LINKS_PER_CLIENT`      | `20`               | Magic links that can be requested by one client address        |
| `LINKS_WINDOW_MINUTES`  | `60`               | Period those two limits cover                                  |
| `TRUSTED_PROXIES`       | none               | Reverse proxies allowed to say who the client is               |
| `CLIENT_ADDRESS_HEADER` | `CF-Connecting-IP` | Header in which they say it                                    |
| `LISTEN_ADDRESS`        | `127.0.0.1`        | Address on the host to listen on                               |
| `LISTEN_PORT`           | `3000`             | Port on the host to listen on                                  |
| `IMAGE_TAG`             | `latest`           | Published image to run: `latest`, or a full commit SHA         |

The app stops with a message in its log if a required setting is missing or any setting is wrong. Until `RESEND_API_KEY` is a real key, everything works except email, and so signing in. To try signing in without one, use `npm run dev`.

On a server, run the published image and build nothing:

```sh
docker compose pull && docker compose up --detach --no-build
```

Data lives in the container's `/data` directory, on a Docker volume that survives restarts and upgrades. `docker compose down --volumes` deletes it. The app creates and upgrades its database there each time it starts.

`/resumeanalyzer/health` answers `ok` with status 200 while the app is up.

## Develop

You need Node.js 22 or later. CI and the Docker image use Node.js 24.

```sh
npm ci
npx playwright install chromium   # once, for the tests
npm run dev                       # http://localhost:3000/resumeanalyzer
```

In development you need no settings. Signups are closed as usual, so open them with `SIGNUPS_OPEN=true npm run dev`. Email isn't sent: each one is written to a file in `data/development/inbox/`, and the log says which.

| Command              | What it does                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `npm run lint`       | Lints everything                                                                    |
| `npm run typecheck`  | Checks types                                                                        |
| `npm run build`      | Builds the production app                                                           |
| `npm test`           | Builds the app, then runs every test against it in a browser                        |
| `npm run test:only`  | Runs tests against the last build, such as `npm run test:only -- tests/health.spec.ts` |
| `npm run fixtures`   | Redraws the synthetic PDFs, after a change to `scripts/make-fixtures.mjs`           |
| `npm run test:image` | Builds the Docker image and runs the tests tagged `@image` against its container    |

The code that turns a PDF into an Analysis is in `analysis/`, and `app/` shows it. When a change there, or a new version of PDF.js, can change an Analysis, increase `RULES_VERSION`.

Every resume in this repo is made up. `scripts/make-fixtures.mjs` draws them into `public/fixtures/` for the Sample Analysis and `tests/fixtures/` for the tests.

`accounts/` holds sign-in and sessions, on top of [Better Auth](https://www.better-auth.com). `currentUser()` there returns the signed-in User. `server/` holds what features share: settings, the database and its migrations, email and rate limits.

The tests start their own copies of the app on free ports, each with a temporary data directory, so they can run beside each other and beside `npm run dev`. `TEST_SUPPORT_DIR` gives those copies a fake inbox and a clock that tests can move. The app refuses to start with it unless `PUBLIC_ORIGIN` is on localhost.

GitHub Actions runs all of these except `fixtures` on pull requests and on `main`. From `main` it then publishes the image it tested to `ghcr.io/crimsoncowlabs/resume-analyzer`, tagged `latest` and with the commit SHA.

## License

[MIT](LICENSE)
