import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const serverFile = path.resolve(".next/standalone/server.js");

export type RunningApp = {
  /** Scheme, host and port, without the base path. */
  origin: string;
  stop: () => Promise<void>;
};

/**
 * Starts the production build on a free port with its own temporary data
 * directory, so that any number of tests can each run an app at the same time.
 * `env` adds to or overrides the app's settings.
 */
export async function startApp(
  env: Record<string, string> = {},
): Promise<RunningApp> {
  if (!existsSync(serverFile)) {
    throw new Error("There is no build to test. Run `npm run build` first.");
  }

  const dataDir = await mkdtemp(path.join(tmpdir(), "resume-analyzer-test-"));
  const removeData = () => rm(dataDir, { recursive: true, force: true });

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
          DATA_DIR: dataDir,
          ...env,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      try {
        await waitUntilReady(child);
      } catch (error) {
        await kill(child);
        if (attempt < 3 && String(error).includes("EADDRINUSE")) continue;
        throw error;
      }

      return {
        // Not 127.0.0.1, because browsers refuse passkeys on an IP address.
        origin: `http://localhost:${port}`,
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

async function freePort(): Promise<number> {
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
 * Waits for this process to say it is listening. Polling the port instead could
 * be answered by an app that another test started.
 */
function waitUntilReady(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = "";
    const fail = (reason: string) => {
      clearTimeout(timer);
      reject(new Error(`The app ${reason}. Its output was:\n${output}`));
    };
    const timer = setTimeout(() => fail("did not start in 20 seconds"), 20_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes("Ready in")) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.once("error", (error) => fail(`could not be run: ${error.message}`));
    child.once("close", (code) => fail(`exited with code ${code}`));
  });
}

async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = new Promise((resolve) => child.once("close", resolve));
  child.kill("SIGKILL");
  await closed;
}
