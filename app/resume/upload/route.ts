import { currentUser, requireOwnOrigin } from "../../../accounts";
import type { Rejection } from "../../../analysis";
import {
  analysisIsBusy,
  runAnalysis,
  type Failure,
} from "../../../analysis-runner";
import { hasLeftovers, resumeIdOf, saveResume } from "../../../resumes";
import { isUploading, startUpload } from "../../../resumes/uploads";
import { consumeLimits } from "../../../server/rate-limit";
import { settings } from "../../../server/settings";
import { MAX_PDF_BYTES } from "../limits";

export type UploadProblem =
  | Rejection
  | Failure
  | "signed-out"
  | "already-has-one"
  | "changed"
  | "already-uploading"
  | "rate-limited"
  | "too-large"
  | "failed";

/**
 * What an upload answers. Without a problem, the Resume has been saved. If
 * `leftovers` is true, a PDF of theirs that we no longer want couldn't be removed
 * from the disk yet: the one that was replaced, or this one if it wasn't saved.
 */
export type UploadAnswer = { problem?: UploadProblem; leftovers?: true };

/**
 * Takes a PDF as the whole body of the request, so its name is never sent. The
 * response starts once the PDF has arrived and ends once it has been analysed
 * and saved. That tells the browser how far it has got, and the proxy that the
 * app hasn't stopped responding.
 *
 * `?replaces=` gives the id of the Resume that the User agreed to replace. The
 * upload is refused unless that is the one they have, or if they have one and
 * didn't agree.
 */
export async function POST(request: Request): Promise<Response> {
  await requireOwnOrigin();
  const user = await currentUser();
  if (!user) return refuse(401, "signed-out");
  const replaces = new URL(request.url).searchParams.get("replaces");
  if (resumeIdOf(user.id) !== replaces) {
    return refuse(409, replaces === null ? "already-has-one" : "changed");
  }
  if (isUploading(user.id)) return refuse(409, "already-uploading");
  if (analysisIsBusy()) return refuse(503, "busy");

  const { uploadsPerUser, uploadsWindowMinutes } = settings();
  const allowed = consumeLimits([
    {
      key: `upload:${user.id}`,
      max: uploadsPerUser,
      windowMinutes: uploadsWindowMinutes,
    },
  ]);
  if (!allowed) return refuse(429, "rate-limited");

  const upload = startUpload(user.id);
  // If the connection is lost, nobody sees the answer.
  const pdf = await readBody(request, MAX_PDF_BYTES, upload.signal).catch(
    () => "lost" as const,
  );
  if (pdf === null || pdf === "lost") {
    upload.end();
    return pdf === null ? refuse(413, "too-large") : refuse(400, "failed");
  }

  // Carries on if the User leaves the page, and is there when they return.
  const answer = analyseAndSave(user.id, pdf, replaces, upload.signal).finally(
    upload.end,
  );
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (text: string) =>
          controller.enqueue(new TextEncoder().encode(text));
        // Nothing is sent before the first byte. JSON may start with a space.
        send(" ");
        const json = JSON.stringify(await answer);
        try {
          send(json);
          controller.close();
        } catch {
          // The User has left the page.
        }
      },
    }),
    { headers },
  );
}

async function analyseAndSave(
  userId: string,
  pdf: Uint8Array,
  replaces: string | null,
  signal: AbortSignal,
): Promise<UploadAnswer> {
  try {
    const result = await runAnalysis(pdf, signal);
    if (!result.ok) return { problem: result.reason };
    const saved = await saveResume(userId, pdf, result.analysis, replaces);
    if (saved) return remaining(userId);
    const problem = signal.aborted ? "cancelled" : "changed";
    return { problem, ...remaining(userId) };
  } catch (error) {
    console.error("A Resume could not be saved:", error);
    return { problem: "failed", ...remaining(userId) };
  }
}

const remaining = (userId: string): UploadAnswer =>
  hasLeftovers(userId) ? { leftovers: true } : {};

/**
 * Stops reading as soon as there is too much, and then returns null. It also
 * stops, with what it has, when `signal` says so.
 */
async function readBody(
  request: Request,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length")) > maxBytes) return null;
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  signal.addEventListener("abort", () => void reader.cancel().catch(() => {}));
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    size += value.length;
    if (size > maxBytes) return null;
    chunks.push(value);
  }
}

const headers = {
  "Content-Type": "application/json",
  // Also stops proxies from holding back the start of the response.
  "Cache-Control": "no-store, no-transform",
  "X-Content-Type-Options": "nosniff",
};

const refuse = (status: number, problem: UploadProblem) =>
  Response.json({ problem } satisfies UploadAnswer, { status, headers });
