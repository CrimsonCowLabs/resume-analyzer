import { currentUser, requireOwnOrigin } from "../../../accounts";
import { resumeIdOf } from "../../../resumes";
import { refreshAnalysis } from "../../../resumes/refresh";
import type { RefreshResult } from "../../../resumes/refreshes";
import { answerHeaders, slowAnswer } from "../../../server/slow-answer";

export type RefreshAnswer = { result: RefreshResult | "signed-out" };

/**
 * Makes the Analysis of the Resume with the id in `?resume=` again, if older rules
 * made it. The page that shows it asks for this, because opening a page must not
 * change anything by itself, or wait this long.
 *
 * It doesn't count towards the User's limit on uploads, because they didn't ask
 * for it. It can't get them around that limit either: it takes no PDF, and does
 * nothing unless the rules have changed, and then only a few times.
 */
export async function POST(request: Request): Promise<Response> {
  await requireOwnOrigin();
  const user = await currentUser();
  if (!user) {
    return Response.json({ result: "signed-out" } satisfies RefreshAnswer, {
      status: 401,
      headers: answerHeaders,
    });
  }
  const id = new URL(request.url).searchParams.get("resume");
  if (id === null || resumeIdOf(user.id) !== id) {
    return Response.json({ result: "changed" } satisfies RefreshAnswer, {
      status: 409,
      headers: answerHeaders,
    });
  }
  // Carries on if the User leaves the page, and is there when they return.
  return slowAnswer(answer(user.id, id));
}

async function answer(userId: string, id: string): Promise<RefreshAnswer> {
  try {
    return { result: await refreshAnalysis(userId, id) };
  } catch (error) {
    console.error("An Analysis could not be made again:", error);
    return { result: "failed" };
  }
}
