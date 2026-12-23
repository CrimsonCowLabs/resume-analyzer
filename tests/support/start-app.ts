import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const serverFile = path.resolve(".next/standalone/server.js");

export type Email = { to: string; subject: string; text: string };

export type RunningApp = {
  /** Scheme, host and port, without the base path. */
  origin: string;
  /** Where the app keeps its data. */
  dataDir: string;
  /** Everything the app has written to its log so far. */
  logs: () => string;
  /** The emails the app has sent to an address, oldest first. */
  emailsTo: (address: string) => Promise<Email[]>;
  /** Moves the app's clock forward. The browser's clock stays as it is. */
  advanceClock: (milliseconds: number) => Promise<void>;
  /** Stops the app at once, as a power cut would, and keeps its data. */
  crash: () => Promise<void>;
  stop: () => Promise<void>;
};

/**
 * Starts the production build on a free port with its own temporary data
 * directory, so that any number of tests can each run an app at the same time.
 * `env` adds to or overrides the app's settings. Signups are open, and email
 * goes to a fake inbox, unless it says otherwise.
 */
export async function startApp(
  env: Record<string, string> = {},
): Promise<RunningApp> {
  if (!existsSync(serverFile)) {
    throw new Error("There is no build to test. Run `npm run build` first.");
  }

  const directory = await mkdtemp(path.join(tmpdir(), "resume-analyzer-test-"));
  const removeData = () => rm(directory, { recursive: true, force: true });
  const supportDir = path.join(directory, "support");
  let clockOffset = 0;

  try {
    // Another process can take the free port before the app does, so try again.
    for (let attempt = 1; ; attempt++) {
      const port = await freePort();
      const child = spawn(process.execPath, [serverFile], {
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          HOSTNAME: "127.0.0.1",
          PORT: String(port),
          DATA_DIR: path.join(directory, "data"),
          // Not 127.0.0.1, because browsers refuse passkeys on an IP address.
          PUBLIC_ORIGIN: `http://localhost:${port}`,
          AUTH_SECRET: "a-secret-that-only-the-tests-use",
          TEST_SUPPORT_DIR: supportDir,
          SIGNUPS_OPEN: "true",
          ...env,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      const record = (chunk: Buffer) => (output += chunk.toString());
      child.stdout.on("data", record);
      child.stderr.on("data", record);

      try {
        await waitUntilReady(child, port);
      } catch (error) {
        await kill(child);
        if (attempt < 3 && String(error).includes("EADDRINUSE")) continue;
        throw error;
      }

      return {
        origin: `http://localhost:${port}`,
        dataDir: env.DATA_DIR ?? path.join(directory, "data"),
        logs: () => output,
        emailsTo: async (address) => {
          const inbox = path.join(supportDir, "inbox");
          const files = (await readdir(inbox).catch(() => []))
            .filter((file) => file.endsWith(".json"))
            .sort();
          const emails = await Promise.all(
            files.map(async (file): Promise<Email> =>
              JSON.parse(await readFile(path.join(inbox, file), "utf8")),
            ),
          );
          return emails.filter(({ to }) => to === address);
        },
        advanceClock: async (milliseconds) => {
          clockOffset += milliseconds;
          await writeFile(
            path.join(supportDir, "clock-offset"),
            String(clockOffset),
          );
        },
        crash: () => kill(child),
        stop: async () => {
          await kill(child);
          await removeData();
        },
      };
    }
  } catch (error) {
    await removeData();
    throw error;
  }
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/**
 * Waits for this process to say it is listening, and then for it to answer,
 * which it does only once it has started up fully. Polling the port from the
 * outset could be answered by an app that another test started.
 */
function waitUntilReady(child: ChildProcess, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = "";
    let listening = false;
    const fail = (reason: string) => {
      clearTimeout(timer);
      reject(new Error(`The app ${reason}. Its output was:\n${output}`));
    };
    const timer = setTimeout(() => fail("did not start in 20 seconds"), 20_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (listening || !output.includes("Ready in")) return;
      listening = true;
      fetch(`http://127.0.0.1:${port}/resumeanalyzer/health`).then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        () => {
          // The app stopped before it answered, so "close" reports why.
        },
      );
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.once("error", (error) => fail(`could not be run: ${error.message}`));
    child.once("close", (code) => fail(`exited with code ${code}`));
  });
}

export async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.kill("SIGKILL");
  await closed;
}
