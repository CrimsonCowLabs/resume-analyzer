// The outage notifier. It runs beside the public proxy, which passes it the
// visits that the app didn't answer. It uses nothing but Node.js, so that it
// has little of its own that can fail.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { watchForOutages } from "./outage.ts";
import { readSettings, type Settings } from "./settings.ts";

const page = readFileSync(new URL("down.html", import.meta.url));
const style = /<style>([^]*)<\/style>/.exec(page.toString())![1]!;
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Length": page.length,
  "Cache-Control": "no-store",
  "Content-Security-Policy": [
    "default-src 'none'",
    `style-src 'sha256-${createHash("sha256").update(style).digest("base64")}'`,
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
};

function start(settings: Settings) {
  const recordFailedVisit = watchForOutages(settings);
  // Takes headers as large as Caddy does, so that no visit gets another answer.
  const server = createServer({ maxHeaderSize: 1 << 20 }, (request, response) => {
    request.resume();
    response.writeHead(503, headers).end(page);
    recordFailedVisit();
  });
  server.listen(settings.port, settings.hostname, () => {
    const { port } = server.address() as AddressInfo;
    console.log(`Listening on port ${port}`);
  });
}

try {
  start(readSettings(process.env));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
