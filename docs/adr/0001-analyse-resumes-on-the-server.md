# Analyse resumes on the server, not in the browser

A Resume is uploaded, stored and analysed on our server, behind a sign-in. Analysing it entirely in the browser would be more private and need no accounts, but we chose the server so that Users can return to a saved Analysis from any device, and because real applicant tracking systems parse on a server too.

## Consequences

- We hold personal data, so we keep as little as we can: one Resume per User, replaced permanently by the next upload, deleted on request, and deleted automatically after 90 days without a sign-in.
- Uploaded Resumes are left out of backups, so that deleting one really removes it. If the disk fails, Users upload again.
- We can't claim that a Resume never leaves the User's device.
