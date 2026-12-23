import { currentUser } from "../../../../accounts";
import { readResumePdf, resumeIdOf } from "../../../../resumes";

/**
 * A User's own PDF. The answer is the same for a Resume that belongs to someone
 * else, one that doesn't exist, and a visitor who isn't signed in.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const user = await currentUser();
  const id = user && resumeIdOf(user.id);
  const isOwn = id && id === (await params).id;
  const pdf = isOwn ? await readResumePdf(id) : null;
  if (!pdf) return new Response("Not found", { status: 404, headers });
  return new Response(new Uint8Array(pdf), {
    headers: {
      ...headers,
      "Content-Type": "application/pdf",
      // Opened on its own, the PDF is downloaded, so that nothing in it runs on
      // the origin we share with the marketing site (ADR-0002).
      "Content-Disposition": 'attachment; filename="resume.pdf"',
    },
  });
}

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; frame-ancestors 'none'; sandbox",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
