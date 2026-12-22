import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test as base } from "@playwright/test";
import { kill } from "./start-app";

type Attempt = {
  accepted: boolean;
  url: string;
  method: string;
  authorization: string | null;
  idempotencyKey: string | null;
  body: { from: string; to: string; subject: string; text: string };
};
/** What the stand-in for Resend does with each email. */
type ResendAnswer = "accept" | "refuse" | "accept, then hang";
type FakeMessage = { done?: true; attempt?: Attempt };

/** When every notifier test begins. */
const START = Date.parse("2030-01-02T03:04:05Z");

type FakeApp = {
  origin: string;
  /** How it treats a request. "down" drops the connection. */
  mode: "up" | "down" | "hanging" | "failing";
  /** The paths requested so far. */
  requests: string[];
  stop: () => Promise<void>;
};

async function startFakeApp(): Promise<FakeApp> {
  const server = createServer((request, response) => {
    app.requests.push(request.url ?? "");
    if (app.mode === "down") request.socket.destroy();
    if (app.mode === "up") response.end("ok");
    if (app.mode === "failing") response.writeHead(500).end("the app's error");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const app: FakeApp = {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    mode: "down",
    requests: [],
    stop: async () => {
      if (!server.listening) return;
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
  return app;
}

export type Notifier = {
  readonly origin: string;
  logs: () => string;
  /** Moves its clock, which otherwise stands still. */
  advance: (milliseconds: number) => Promise<void>;
  answerFromResend: (answer: ResendAnswer) => Promise<void>;
  attempts: Attempt[];
  /** What Resend delivers: it ignores a repeated idempotency key. */
  inbox: () => Attempt["body"][];
  /** Kills it, then starts it again on the same data, some time later. */
  restart: (after?: number) => Promise<void>;
  stop: () => Promise<void>;
};

/** Starts the notifier from its source. `env` adds to or overrides settings. */
export async function startNotifier(
  env: Record<string, string>,
): Promise<Notifier> {
  let now = START;
  let output = "";
  let answer: ResendAnswer = "accept";
  const attempts: Attempt[] = [];

  const start = async () => {
    const child = spawn(process.execPath, ["notifier/server.ts"], {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        HOSTNAME: "127.0.0.1",
        PORT: "0",
        RESEND_API_KEY: "made-up-key",
        EMAIL_FROM: "Resume Analyzer <alerts@example.com>",
        ALERT_TO: "maintainer@example.com",
        NODE_OPTIONS: "--import ./tests/support/notifier-fakes.mjs",
        FAKE_NOW: String(now),
        FAKE_RESEND_ANSWER: answer,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    child.on("message", ({ attempt }: FakeMessage) => {
      if (attempt) attempts.push(attempt);
    });
    const port = await new Promise<string>((resolve, reject) => {
      let started = "";
      const read = (chunk: Buffer) => {
        output += chunk.toString();
        started += chunk.toString();
        const listening = /Listening on port (\d+)/.exec(started);
        if (listening) resolve(listening[1]!);
      };
      child.stdout!.on("data", read);
      child.stderr!.on("data", read);
      child.once("close", (code) =>
        reject(new Error(`The notifier exited with code ${code}:\n${started}`)),
      );
    });
    const tell = (message: object) =>
      new Promise<void>((resolve) => {
        const listen = ({ done }: FakeMessage) => {
          if (!done) return;
          child.off("message", listen);
          resolve();
        };
        child.on("message", listen);
        child.send(message);
      });
    return { child, tell, origin: `http://127.0.0.1:${port}` };
  };

  let running = await start();
  return {
    get origin() {
      return running.origin;
    },
    logs: () => output,
    advance: async (milliseconds) => {
      now += milliseconds;
      await running.tell({ advance: milliseconds });
    },
    answerFromResend: async (next) => {
      answer = next;
      await running.tell({ answer });
    },
    attempts,
    inbox: () => [
      ...new Map(
        attempts
          .filter(({ accepted }) => accepted)
          .map(({ idempotencyKey, body }) => [idempotencyKey, body]),
      ).values(),
    ],
    restart: async (after = 0) => {
      await kill(running.child);
      now += after;
      running = await start();
    },
    stop: () => kill(running.child),
  };
}

export const test = base.extend<{
  dataDir: string;
  app: FakeApp;
  notifier: Notifier;
}>({
  dataDir: async ({}, use) => {
    const directory = await mkdtemp(path.join(tmpdir(), "outage-notifier-"));
    await use(directory);
    await rm(directory, { recursive: true, force: true });
  },
  app: async ({}, use) => {
    const app = await startFakeApp();
    await use(app);
    await app.stop();
  },
  notifier: async ({ app, dataDir }, use) => {
    const notifier = await startNotifier({
      APP_ADDRESS: app.origin,
      DATA_DIR: dataDir,
    });
    await use(notifier);
    await notifier.stop();
  },
});
