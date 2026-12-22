# Serve the app from a path on crimsoncowlabs.com

The app lives at `crimsoncowlabs.com/resumeanalyzer` rather than on its own subdomain, so that it is part of the main site. Browsers therefore treat it and the marketing site as one origin: a script-injection bug in either could reach the other's signed-in pages. We accept that risk for a small tool and limit it.

## Consequences

- Session cookies are limited to the `/resumeanalyzer` path. This stops them being sent to the marketing site, but doesn't isolate the two sites from each other's scripts.
- The app sets a strict content security policy and treats all text taken from a Resume as untrusted.
- Passkeys are registered to `crimsoncowlabs.com`, so they would still work if the app later moved to a subdomain.
