# Resume Analyzer

Upload your resume PDF and see it the way an applicant tracking system (ATS) does.

A resume that looks good on screen can come out scrambled once an ATS extracts its text. This project aims to show you what your PDF looks like after you upload it.

**Status:** early. The landing page works; you can't upload a resume yet. Follow progress in [Issues](https://github.com/CrimsonCowLabs/resume-analyzer/issues).

The app is served under the path `/resumeanalyzer`, in development as well as in production.

## Run it with Docker

You need Docker with Compose 2.24 or later.

```sh
docker compose up --build
```

Then open <http://localhost:3000/resumeanalyzer>.

To change the listening address, port or image version, copy the example settings and edit the copy:

```sh
cp .env.example .env
```

| Setting          | Default     | Meaning                                                   |
| ---------------- | ----------- | --------------------------------------------------------- |
| `LISTEN_ADDRESS` | `127.0.0.1` | Address on the host to listen on                          |
| `LISTEN_PORT`    | `3000`      | Port on the host to listen on                             |
| `IMAGE_TAG`      | `latest`    | Published image to run: `latest`, or a full commit SHA    |

On a server, run the published image and build nothing:

```sh
docker compose pull && docker compose up --detach --no-build
```

Data lives in the container's `/data` directory, on a Docker volume that survives restarts and upgrades. `docker compose down --volumes` deletes it.

`/resumeanalyzer/health` answers `ok` with status 200 while the app is up.

## Develop

You need Node.js 22 or later. CI and the Docker image use Node.js 24.

```sh
npm ci
npx playwright install chromium   # once, for the tests
npm run dev                       # http://localhost:3000/resumeanalyzer
```

| Command              | What it does                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `npm run lint`       | Lints everything                                                                    |
| `npm run typecheck`  | Checks types                                                                        |
| `npm run build`      | Builds the production app                                                           |
| `npm test`           | Builds the app, then runs every test against it in a browser                        |
| `npm run test:only`  | Runs tests against the last build, such as `npm run test:only -- tests/health.spec.ts` |
| `npm run test:image` | Builds the Docker image and runs the tests tagged `@image` against its container    |

The tests start their own copies of the app on free ports, each with a temporary data directory, so they can run beside each other and beside `npm run dev`.

GitHub Actions runs all of these on pull requests and on `main`. From `main` it then publishes the image it tested to `ghcr.io/crimsoncowlabs/resume-analyzer`, tagged `latest` and with the commit SHA.

## License

[MIT](LICENSE)
