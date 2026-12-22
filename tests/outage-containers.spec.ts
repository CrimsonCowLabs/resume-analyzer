// Needs containers, so `npm run test:notifier-image` runs these.
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect } from "@playwright/test";
import { freePort } from "./support/start-app";
import { startNotifier, test as base } from "./support/start-notifier";

const run = promisify(execFile);
const CADDY = "caddy:2.11.7-alpine";
const example = path.resolve("notifier/Caddyfile.example");
const downPage = path.resolve("notifier/down.html");
const mountPage = [
  "--volume",
  `${downPage}:/etc/caddy/resumeanalyzer/down.html:ro`,
];

type Received = { method: string; url: string; headers: IncomingHttpHeaders };

async function startServer(name: string) {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    const { method = "", url = "", headers } = request;
    received.push({ method, url, headers });
    request.resume();
    if (url.endsWith("/hang")) return;
    const status = Number(/\/status\/(\d+)/.exec(url)?.[1] ?? 200);
    response.writeHead(status, { "X-From": name }).end(`${name} ${status}`);
  });
  const listen = (port: number) =>
    new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  await listen(0);
  const { port } = server.address() as AddressInfo;
  return {
    address: `127.0.0.1:${port}`,
    received,
    start: () => listen(port),
    stop: async () => {
      if (!server.listening) return;
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

/** Runs the example with its placeholders filled in and a shorter timeout. */
async function startCaddy(
  addresses: { app: string; notifier: string; marketing: string },
  cloudflare?: string,
) {
  const directory = await mkdtemp(path.join(tmpdir(), "outage-caddy-"));
  const name = path.basename(directory).toLowerCase();
  const origin = `http://127.0.0.1:${await freePort()}`;
  const internalPort = String(await freePort());
  let config = await readFile(example, "utf8");
  const replace = (from: string, to: string) => {
    const parts = config.split(from);
    if (parts.length < 2) throw new Error(`The example has no ${from}`);
    config = parts.join(to);
  };
  replace("\nexample.com {", `\n${origin.replace("127.0.0.1", "")} {`);
  replace("192.0.2.10:3000", addresses.app);
  replace("127.0.0.1:3001", addresses.notifier);
  replace("127.0.0.1:8080", addresses.marketing);
  replace("3002", internalPort);
  replace("response_header_timeout 45s", "response_header_timeout 1s");
  if (cloudflare) replace("173.245.48.0/20", cloudflare);
  const file = path.join(directory, "Caddyfile");
  await writeFile(file, `{\n\tadmin off\n}\n${config}`);

  const stop = async () => {
    await run("docker", ["rm", "--force", name]);
    await rm(directory, { recursive: true, force: true });
  };
  await run("docker", [
    ...["run", "--detach", "--name", name, "--network", "host"],
    ...["--volume", `${file}:/etc/caddy/Caddyfile:ro`],
    ...mountPage,
    CADDY,
  ]);
  try {
    await expect(async () => {
      expect((await fetch(origin)).status).toBe(200);
    }).toPass({ timeout: 10_000 });
  } catch (error) {
    const { stderr } = await run("docker", ["logs", name]);
    await stop();
    throw new Error(`Caddy didn't start:\n${stderr}`, { cause: error });
  }
  return { origin, stop };
}

type Server = Awaited<ReturnType<typeof startServer>>;
type Caddy = Awaited<ReturnType<typeof startCaddy>>;

const test = base.extend<{
  resumeAnalyzer: Server;
  marketing: Server;
  cloudflare: string | undefined;
  caddy: Caddy;
}>({
  resumeAnalyzer: async ({}, use) => {
    const server = await startServer("app");
    await use(server);
    await server.stop();
  },
  marketing: async ({}, use) => {
    const server = await startServer("marketing");
    await use(server);
    await server.stop();
  },
  notifier: async ({ resumeAnalyzer, dataDir }, use) => {
    const notifier = await startNotifier({
      APP_ADDRESS: `http://${resumeAnalyzer.address}`,
      DATA_DIR: dataDir,
    });
    await use(notifier);
    await notifier.stop();
  },
  cloudflare: [undefined, { option: true }],
  caddy: async ({ resumeAnalyzer, marketing, notifier, cloudflare }, use) => {
    const caddy = await startCaddy(
      {
        app: resumeAnalyzer.address,
        notifier: new URL(notifier.origin).host,
        marketing: marketing.address,
      },
      cloudflare,
    );
    await use(caddy);
    await caddy.stop();
  },
});

test.describe("the example proxy configuration", { tag: "@containers" }, () => {
  test("is valid and formatted as it stands", async () => {
    const caddy = (...args: string[]) =>
      run("docker", [
        ...["run", "--rm", "--volume", `${example}:/etc/caddy/Caddyfile:ro`],
        ...mountPage,
        ...[CADDY, "caddy", ...args],
      ]);
    await caddy("validate", "--config", "/etc/caddy/Caddyfile");
    const { stdout } = await caddy("fmt", "/etc/caddy/Caddyfile");
    expect(stdout).toBe(await readFile(example, "utf8"));
  });

  test("sends each site its own requests", async ({ caddy }) => {
    for (const [target, name] of [
      ["/resumeanalyzer", "app"],
      ["/resumeanalyzer/sample?a=b", "app"],
      ["/", "marketing"],
      ["/resumeanalyzers", "marketing"],
    ]) {
      const response = await fetch(caddy.origin + target);
      expect(await response.text()).toBe(`${name} 200`);
    }
  });

  test("passes on errors that a running app returns", async ({
    caddy,
    notifier,
  }) => {
    for (const status of [404, 500, 502, 503, 504]) {
      const response = await fetch(
        `${caddy.origin}/resumeanalyzer/status/${status}`,
      );
      expect(response.status).toBe(status);
      expect(await response.text()).toBe(`app ${status}`);
    }
    await notifier.advance(3 * 60_000);
    expect(notifier.logs()).not.toContain("The app");
  });

  test("hands over visits that the app doesn't answer in time", async ({
    caddy,
    notifier,
  }) => {
    const response = await fetch(`${caddy.origin}/resumeanalyzer/hang`);
    expect(response.status).toBe(503);
    expect(await response.text()).toBe(await readFile(downPage, "utf8"));

    // The health endpoint answers, so this wasn't worth an email.
    await notifier.advance(2 * 60_000);
    await expect.poll(notifier.logs).toContain("The app is answering again");
  });

  for (const method of ["GET", "HEAD", "POST", "PUT", "DELETE"]) {
    test(`hands over a ${method} when the app can't be reached`, async ({
      caddy,
      notifier,
      resumeAnalyzer,
    }) => {
      await resumeAnalyzer.stop();
      const response = await fetch(`${caddy.origin}/resumeanalyzer/upload?a`, {
        method,
        body: /GET|HEAD/.test(method) ? undefined : "x".repeat(5_000_000),
      });
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.text()).toBe(
        method === "HEAD" ? "" : await readFile(downPage, "utf8"),
      );

      await notifier.advance(2 * 60_000);
      await expect.poll(() => notifier.inbox().length).toBe(1);
    });
  }

  test("serves the same page itself when the notifier is down too", async ({
    caddy,
    notifier,
    page,
    resumeAnalyzer,
  }) => {
    await resumeAnalyzer.stop();
    const visit = (init?: RequestInit) =>
      fetch(`${caddy.origin}/resumeanalyzer/sample`, init);
    const describe = async (response: Response) => ({
      status: response.status,
      body: await response.text(),
      ...Object.fromEntries(
        ["cache-control", "content-type", "content-security-policy"].map(
          (name) => [name, response.headers.get(name)],
        ),
      ),
    });
    const fromNotifier = await describe(await visit());
    await notifier.stop();

    const visits: RequestInit[] = [
      {},
      { method: "POST", body: "x".repeat(5_000_000) },
      { headers: { Range: "bytes=0-9" } },
      { headers: { "If-Modified-Since": new Date().toUTCString() } },
    ];
    for (const init of visits) {
      expect(await describe(await visit(init))).toEqual(fromNotifier);
    }

    await page.goto(`${caddy.origin}/resumeanalyzer`);
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      "rgb(233, 238, 236)",
    );
  });

  test("leaves the marketing site's errors and requests alone", async ({
    caddy,
    marketing,
    notifier,
    resumeAnalyzer,
  }) => {
    await resumeAnalyzer.stop();
    expect((await fetch(caddy.origin)).status).toBe(200);

    await marketing.stop();
    const response = await fetch(caddy.origin);
    expect(response.status).toBe(502);
    expect(await response.text()).toBe("");
    await notifier.advance(3 * 60_000);
    expect(notifier.logs()).not.toContain("The app");
  });

  const claim = async (caddy: Caddy, server: Server) => {
    await fetch(`${caddy.origin}/resumeanalyzer`, {
      headers: { "CF-Connecting-IP": "203.0.113.7" },
    });
    return server.received.at(-1)!.headers["cf-connecting-ip"];
  };

  test("doesn't let visitors who bypass Cloudflare choose their address", async ({
    caddy,
    resumeAnalyzer,
  }) => {
    expect(await claim(caddy, resumeAnalyzer)).toBe("127.0.0.1");
  });

  test.describe("behind Cloudflare", () => {
    test.use({ cloudflare: "127.0.0.0/8" });

    test("passes on the address Cloudflare gives", async ({
      caddy,
      resumeAnalyzer,
    }) => {
      expect(await claim(caddy, resumeAnalyzer)).toBe("203.0.113.7");
    });
  });
});

test("the image serves the down page", { tag: "@containers" }, async () => {
  const response = await fetch(`${process.env.NOTIFIER_ORIGIN}/resumeanalyzer`);

  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).toBe(await readFile(downPage, "utf8"));
});
