import { spawn } from "node:child_process";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import type { Analysis, Rejection } from "../analysis";
import { once } from "../server/once";
import { parseResult } from "./result";
import { TIME_LIMIT_SECONDS } from "./time-limit";

export type Failure = "busy" | "too-slow" | "crashed" | "cancelled";

export type RunResult =
  | { ok: true; analysis: Analysis }
  | { ok: false; reason: Rejection | Failure };

/** How many analyses run at the same time, for everyone together. */
const MAX_RUNNING = 2;

/** Limits PDF.js's objects and strings, so that most crashes are orderly. */
const HEAP_MB = 256;

/**
 * Limits all the private memory the process can write to, whatever asks for it.
 * That includes the buffers PDF.js unpacks data into, which HEAP_MB doesn't
 * cover. It leaves out only what is shared or read-only, such as Node.js itself.
 *
 * Node.js 24 sets aside 512 MB for compiled code as it starts. That counts here
 * although hardly any of it is ever used, so about 512 MB is left for the rest.
 */
const MEMORY_MB = 1024;

/** Stops a process that outlives the app, which can then no longer stop it. */
const CPU_SECONDS = 2 * TIME_LIMIT_SECONDS;

/** Far more than ten pages of text need. */
const MAX_RESULT_BYTES = 5 * 1024 * 1024;

const running = () => once("running-analyses", () => ({ count: 0 }));

/** Whether an analysis started now would be refused. */
export const analysisIsBusy = () => running().count >= MAX_RUNNING;

/**
 * Analyses a PDF in a process of its own, so that one which crashes or stalls
 * PDF.js can't harm the app. The process gets the PDF and nothing else: none of
 * the app's settings, and no right to read its data or write any file.
 *
 * `signal` stops it early, and the result is then "cancelled".
 */
export async function runAnalysis(
  pdf: Uint8Array,
  signal: AbortSignal,
): Promise<RunResult> {
  if (signal.aborted) return { ok: false, reason: "cancelled" };
  if (analysisIsBusy()) return { ok: false, reason: "busy" };
  running().count++;
  try {
    return await run(pdf, signal);
  } finally {
    running().count--;
  }
}

async function run(pdf: Uint8Array, signal: AbortSignal): Promise<RunResult> {
  const child = start();
  let tooSlow = false;
  const timer = setTimeout(() => {
    tooSlow = true;
    // Unlike other signals, this one stops a process that is stuck in a loop.
    child.kill("SIGKILL");
  }, TIME_LIMIT_SECONDS * 1000);
  const cancel = () => child.kill("SIGKILL");
  signal.addEventListener("abort", cancel);

  // Resolves once the process has gone, so it never outlives its turn.
  const ended = new Promise<string>((resolve) => {
    child.once("error", (error: NodeJS.ErrnoException) =>
      resolve(`could not run (${error.code})`),
    );
    child.once("close", (code, signal) =>
      resolve(signal ? `was stopped by ${signal}` : `exited with code ${code}`),
    );
  });
  // It may stop before reading everything, which "close" reports better.
  const input = child.stdio[0] as Writable;
  input.on("error", () => {});
  input.end(pdf);

  const output = await readResult(child.stdio[3] as Readable, () =>
    child.kill("SIGKILL"),
  );
  const ending = await ended;
  clearTimeout(timer);
  signal.removeEventListener("abort", cancel);

  if (signal.aborted) return { ok: false, reason: "cancelled" };
  if (tooSlow) {
    console.error(`An analysis was stopped after ${TIME_LIMIT_SECONDS} seconds.`);
    return { ok: false, reason: "too-slow" };
  }
  const result = output === null ? null : parseResult(output);
  if (!result) {
    console.error(`An analysis gave no usable result. Its process ${ending}.`);
    return { ok: false, reason: "crashed" };
  }
  return result.ok ? result : { ok: false, reason: result.rejection };
}

function start() {
  // next.config.ts lists the files this needs. Without the comment, the build
  // would guess at them, and add the whole project.
  const root = process.cwd();
  const inRoot = (name: string) =>
    path.join(/* turbopackIgnore: true */ root, name);
  const node = [
    process.execPath,
    `--max-old-space-size=${HEAP_MB}`,
    "--permission",
    ...["analysis", "analysis-runner", "node_modules", "package.json"].map(
      (name) => `--allow-fs-read=${inRoot(name)}`,
    ),
    inRoot("analysis-runner/child.ts"),
  ];
  // The shell sets limits that Node.js can't, then becomes Node.js, so there is
  // only one process to stop. A core dump would hold the Resume.
  const limits = `ulimit -c 0 && ulimit -t ${CPU_SECONDS} && ulimit -d ${MEMORY_MB * 1024}`;
  return spawn("/bin/sh", ["-c", `${limits} && exec "$0" "$@"`, ...node], {
    cwd: root,
    env: {} as NodeJS.ProcessEnv,
    stdio: ["pipe", "ignore", "ignore", "pipe"],
  });
}

/** Everything a process writes, or null if that is too much. */
async function readResult(
  pipe: Readable,
  stop: () => void,
): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of pipe as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_RESULT_BYTES) {
        stop();
        return null;
      }
      chunks.push(chunk);
    }
  } catch {
    return null;
  }
  return Buffer.concat(chunks).toString("utf8");
}
