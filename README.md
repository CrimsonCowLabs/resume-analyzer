# Resume Analyzer

Upload your resume PDF and see it the way an applicant tracking system (ATS) does.

A resume that looks good on screen can come out scrambled once an ATS extracts its text. This project aims to show you what your PDF looks like after you upload it.

You can open a Sample Analysis of a made-up resume at `/resumeanalyzer/sample`, or sign in, upload your own and come back to its Analysis later. If the rules have improved by then, opening it makes a new Analysis from the stored PDF. After signing up by emailed link, you can add a passkey in settings and sign in with that. You can replace or delete your Resume on the page that shows it, and delete your account in settings. A Resume whose User hasn't signed in for 90 days is deleted, after a warning by email. Report problems in [Issues](https://github.com/CrimsonCowLabs/resume-analyzer/issues).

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
| `PASSKEY_DOMAIN`        | host of `PUBLIC_ORIGIN` | Domain passkeys are registered to: that host or a parent domain. Changing it stops existing passkeys working |
| `AUTH_SECRET`           | required           | Random secret of at least 32 characters that signs cookies     |
| `RESEND_API_KEY`        | required           | Key for sending email through [Resend](https://resend.com)     |
| `EMAIL_FROM`            | required           | Sender of the app's email, on a domain verified in Resend      |
| `SIGNUPS_OPEN`          | `false`            | Whether people without an account can sign up                  |
| `LINKS_PER_EMAIL`       | `5`                | Magic links that can be requested for one email address        |
| `LINKS_PER_CLIENT`      | `20`               | Magic links that can be requested by one client address        |
| `LINKS_WINDOW_MINUTES`  | `60`               | Period those two limits cover                                  |
| `PASSKEY_TRIES_PER_CLIENT` | `60`            | Times one client address can start signing in with a passkey, and start adding one |
| `PASSKEY_TRIES_WINDOW_MINUTES` | `60`        | Period those two limits cover                                  |
| `UPLOADS_PER_USER`      | `10`               | PDFs one User can upload, counting those that are rejected     |
| `UPLOADS_WINDOW_MINUTES` | `60`              | Period that limit covers                                       |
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

Resumes and their Analyses are in `/data/resumes`, apart from the database. Leave that directory out of any backup, so that deleting a Resume really removes it (ADR-0001). After a restore without it, the app forgets those Resumes as it starts, and Users can upload again.

Deleting a Resume or an account removes its files at once and erases its records from the database file, not just from the tables. Starting the app erases anything that an earlier version left there. If a file can't be removed, the User is told, the log has an error, and the app tries again until it works. What this can't cover is the disk underneath: solid-state drives, file systems that copy on write, and snapshots of the volume can keep old blocks for a while. Encrypt the disk if that matters to you, and don't keep snapshots of the volume.

Every hour, and when it starts, the app deletes forgotten Resumes and expired records of sign-ins, requests and rate limits. It emails a User who has a Resume 83 days after their last sign-in, and deletes the Resume at 90 days, but never less than 7 days after the email was sent. Signing in stops that. An email that can't be sent is tried again after an hour, and less and less often, down to once a day, if Resend refuses it. The Resume stays until it has been sent, even if the address no longer exists, so look out for "A warning before deleting a Resume could not be sent" in the log. These emails count towards your Resend quota, as sign-in links do. If the app stops while it sends one, it sends the same one again, and Resend ignores that within 24 hours. A User could get it twice only if the app then stays down, or can't reach Resend, for about a day. All these times go by the server's clock, so keep it right.

Each upload is analysed in a process of its own that can use about 512 MB of memory, and at most two run at once. Allow about 1 GB for them on top of what the app itself uses. The limit itself is 1 GB each, because Node.js 24 sets aside 512 MB for compiled code and leaves nearly all of it unused.

After an upgrade with improved rules, each saved Analysis is made again when its User next opens it. Only one of these runs at a time, so that uploads still get a place, and the others see their old Analysis while they wait. They don't count towards `UPLOADS_PER_USER`. If one fails, the old Analysis stays with a note, and is tried on up to two more visits, or none if the new rules reject the PDF. After going back to an earlier version of the app, an Analysis made by the newer rules stays as it is.

`/resumeanalyzer/health` answers `ok` with status 200 while the app is up.

## Handle Outages

The app can't report its own Outage, so a small separate service, the outage notifier, runs beside the public proxy. During an Outage the proxy passes it each failed visit. It answers with a page saying that the site isn't responding, and emails the maintainer if the app still doesn't answer 2 minutes later. It sends at most one email in any 24 hours. Everything it needs is in `notifier/`:

1. Copy `compose.yaml` and `.env.example` to the proxy's machine, rename the second to `.env`, and fill it in.
2. Start the notifier with `docker compose up --detach --no-build`.
3. Copy `down.html` there too. The proxy serves this copy if the notifier is down as well. Copy it again, along with the policy in the proxy's configuration, whenever it changes.
4. Add the marked parts of `Caddyfile.example` to the proxy's configuration, and run `caddy validate` before loading it.

| Setting          | Default     | Meaning                                                              |
| ---------------- | ----------- | -------------------------------------------------------------------- |
| `APP_ADDRESS`    | required    | Address at which this machine reaches the app, without the path      |
| `RESEND_API_KEY` | required    | Key for sending email through Resend                                 |
| `EMAIL_FROM`     | required    | Sender of the email, on a domain verified in Resend                  |
| `ALERT_TO`       | required    | Address the email goes to                                            |
| `LISTEN_ADDRESS` | `127.0.0.1` | Address on the host to listen on. Never one the public can reach     |
| `LISTEN_PORT`    | `3001`      | Port on the host to listen on                                        |
| `IMAGE_TAG`      | `latest`    | Published image to run: `latest`, or a full commit SHA               |

The notifier remembers unfinished checks and its last email in `/data`, on a Docker volume. If an email can't be sent, it tries again every 10 minutes and says so in its log. Anyone who can reach its port can cause a check, so only the proxy should.

## Develop

You need Node.js 22.18 or later. CI and the Docker image use Node.js 24.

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
| `npm test`           | Builds the app, then runs every test against it, except those that need containers  |
| `npm run test:only`  | Runs tests against the last build, such as `npm run test:only -- tests/health.spec.ts` |
| `npm run fixtures`   | Redraws the synthetic PDFs, after a change to `scripts/make-fixtures.mjs`           |
| `npm run test:image` | Builds the Docker image and runs the tests tagged `@image` against its container, then an upload in a copy with the test support below |
| `npm run test:notifier-image` | Builds the outage notifier's image, then tests it and the example proxy configuration in containers. Needs Linux |

The code that turns a PDF into an Analysis is in `analysis/`, and `app/` shows it. `contact.ts`, `work.ts`, `education.ts` and `skills.ts` each fill in a part of the Parsed Profile. `headings.ts` knows the headings, `sections.ts` divides a resume at them, `entries.ts` has what jobs and education share, `dates.ts` finds dates, `text.ts` splits text into lines, and `language.ts` tells whether a resume is in English. `findings.ts` holds a rule for each kind of Finding, except those about missing, garbled or hidden text, stray characters and large images, which are in `unreadable.ts`, and the one about reading order, which is in `reading-order.ts`. `wording.ts` quotes text in them safely. `read-pdf.ts` gets the text from PDF.js, and `read-drawing.ts` follows how each page is drawn, to learn which text nobody can see and where the images are. When a change there, or a new version of PDF.js, can change an Analysis, increase `RULES_VERSION`, and stored Analyses are made again.

Every resume in this repo is made up. `scripts/make-fixtures.mjs` draws them into `public/fixtures/` for the Sample Analysis and `tests/fixtures/` for the tests. Tests that need many small variations draw them with `tests/support/draw-resume.ts`, or with `tests/support/raw-pdf.ts` for what PDFKit can't draw.

`analysis-runner/` analyses uploads and stored Resumes in a separate process that is stopped if it takes 30 seconds or too much memory, or if the User deletes their Resume or account in the meantime. That process gets no settings and can't read `DATA_DIR`. It runs `analysis/` and `analysis-runner/child.ts` as they are, without a build, so their imports need full file names, such as `./types.ts`. `resumes/` stores each User's Resume and its Analysis, replaces and deletes them, and knows which uploads are in progress. `refresh.ts` there makes an Analysis again if older rules made it, and `refreshes.ts` lets a deletion or replacement stop that. A Resume's id changes whenever its PDF does, so anything that changes or deletes one says which id it means.

`tests/fixtures/crashes-parser.pdf` and `stalls-parser.pdf` really crash and stall PDF.js, so be careful where you open them.

The privacy page, `app/privacy/page.tsx`, says what the app stores, who could see it and how it is removed. Update it in the same change as anything that makes it untrue.

`accounts/` holds sign-in, passkeys and sessions, on top of [Better Auth](https://www.better-auth.com). `currentUser()` there returns the signed-in User, and `deleteAccount()` removes one. If you store something else about Users, give it a foreign key to `user(id)` that cascades, or delete it there too. `retention/` deletes forgotten Resumes, warns their Users first, and clears expired records. `server/` holds what features share: settings, the database and its migrations, email and rate limits.

The tests start their own copies of the app on free ports, each with a temporary data directory, so they can run beside each other and beside `npm run dev`. The outage notifier's tests load their fake inbox and clock from `tests/support/`, so its own code has no test mode. For the app, `TEST_SUPPORT_DIR` gives its copies a fake inbox and a clock that tests can move, which also makes the cleanup due. The app refuses to start with it unless `PUBLIC_ORIGIN` is on localhost.

GitHub Actions runs all of these except `fixtures` on pull requests and on `main`. From `main` it then publishes the images it tested to `ghcr.io/crimsoncowlabs/resume-analyzer` and `ghcr.io/crimsoncowlabs/resume-analyzer-notifier`, tagged `latest` and with the commit SHA.

## License

[MIT](LICENSE)
