import { currentUser, requireOwnOrigin } from "../../../accounts";
import type { Rejection } from "../../../analysis";
import {
  analysisIsBusy,
  runAnalysis,
  type Failure,
} from "../../../analysis-runner";
import { resumeIdOf, saveResume } from "../../../resumes";
import { once } from "../../../server/once";
import { consumeLimits } from "../../../server/rate-limit";
import { settings } from "../../../server/settings";
import { MAX_PDF_BYTES } from "../limits";

export type UploadProblem =
  | Rejection
  | Failure
  | "signed-out"
  | "already-has-one"
  | "already-uploading"
  | "rate-limited"
  | "too-large"
  | "failed";

/** What an upload answers. Without a problem, the Resume has been saved. */
export type UploadAnswer = { problem?: UploadProblem };

/** The Users whose uploads are in progress. */
const uploading = () => once("uploading", () => new Set<string>());

/**
 * Takes a PDF as the whole body of the request, so its name is never sent. The
 * response starts once the PDF has arrived and ends once it has been analysed
 * and saved. That tells the browser how far it has got, and the proxy that the
 * app hasn't stopped responding.
 */
export async function POST(request: Request): Promise<Response> {
  await requireOwnOrigin();
  const user = await currentUser();
  if (!user) return refuse(401, "signed-out");
  if (resumeIdOf(user.id)) return refuse(409, "already-has-one");
  if (uploading().has(user.id)) return refuse(409, "already-uploading");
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

  uploading().add(user.id);
  // If the connection is lost, nobody sees the answer.
  const pdf = await readBody(request, MAX_PDF_BYTES).catch(() => "lost" as const);
  if (pdf === null || pdf === "lost") {
    uploading().delete(user.id);
    return pdf === null ? refuse(413, "too-large") : refuse(400, "failed");
  }

  // Carries on if the User leaves the page, and is there when they return.
  const answer = analyseAndSave(user.id, pdf).finally(() =>
    uploading().delete(user.id),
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
): Promise<UploadAnswer> {
  try {
    const result = await runAnalysis(pdf);
    if (!result.ok) return { problem: result.reason };
    const saved = await saveResume(userId, pdf, result.analysis);
    return saved ? {} : { problem: "already-has-one" };
  } catch (error) {
    console.error("A Resume could not be saved:", error);
    return { problem: "failed" };
  }
}

/** Stops reading as soon as there is too much, and then returns null. */
async function readBody(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length")) > maxBytes) return null;
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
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
