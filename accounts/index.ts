import { isAPIError } from "better-auth/api";
import { headers } from "next/headers";
import { after } from "next/server";
import { cache } from "react";
import { z } from "zod";
import { clientAddress } from "../server/client-address";
import { consumeLimits } from "../server/rate-limit";
import { settings } from "../server/settings";
import { auth, deleteExpiredRequests } from "./auth";
import { cookieOnly } from "./cookie-only";
import { inTurn } from "./in-turn";

export type User = { id: string; email: string };

/** Whether someone without an account can sign up. */
export const signupsOpen = () => settings().signupsOpen;

/** The User who made this request, or null if nobody is signed in. */
export const currentUser = cache(async (): Promise<User | null> => {
  const session = await auth().api.getSession({ headers: await cookieOnly() });
  return session && { id: session.user.id, email: session.user.email };
});

const emailAddress = z.string().trim().toLowerCase().max(254).pipe(z.email());

/**
 * Emails a magic link. The answer never depends on whether the address has an
 * account, and neither does the time it takes, because everything that does
 * depend on it happens after the response.
 */
export async function requestMagicLink(
  input: unknown,
): Promise<"accepted" | "invalid-email" | "rate-limited"> {
  await requireOwnOrigin();
  const parsed = emailAddress.safeParse(input);
  if (!parsed.success) return "invalid-email";
  const email = parsed.data;

  const { linksPerEmail, linksPerClient, linksWindowMinutes } = settings();
  const allowed = consumeLimits([
    {
      key: `link-email:${email}`,
      max: linksPerEmail,
      windowMinutes: linksWindowMinutes,
    },
    {
      key: `link-client:${await clientAddress()}`,
      max: linksPerClient,
      windowMinutes: linksWindowMinutes,
    },
  ]);
  if (!allowed) return "rate-limited";

  after(async () => {
    try {
      if (!signupsOpen() && !(await hasAccount(email))) return;
      await auth().api.signInMagicLink({
        body: { email },
        headers: new Headers(),
      });
    } catch (error) {
      console.error("A magic link could not be sent:", error);
    }
  });
  return "accepted";
}

/** Uses up a magic link and signs its owner in, signing them up if needed. */
export async function completeSignIn(
  token: string,
): Promise<"signed-in" | "invalid-link" | "signups-closed"> {
  await requireOwnOrigin();
  await deleteExpiredRequests();
  try {
    // No headers, so that the session doesn't record the visitor's browser.
    await inTurn(() =>
      auth().api.magicLinkVerify({ query: { token }, headers: new Headers() }),
    );
    return "signed-in";
  } catch (error) {
    // Better Auth reports a refusal as a redirect with the reason in it.
    const location = isAPIError(error)
      ? new Headers(error.headers).get("location")
      : null;
    const reason = location && new URL(location).searchParams.get("error");
    if (reason === "INVALID_TOKEN") return "invalid-link";
    if (reason === "new_user_signup_disabled") return "signups-closed";
    throw error;
  }
}

export async function signOut(): Promise<void> {
  await requireOwnOrigin();
  await auth().api.signOut({ headers: await cookieOnly() });
}

async function hasAccount(email: string): Promise<boolean> {
  const { internalAdapter } = await auth().$context;
  return (await internalAdapter.findUserByEmail(email)) !== null;
}

/**
 * Stops another site from acting as a visitor. Everything that changes something
 * for whoever is signed in must call this first. Next.js compares Origin with the
 * Host header, but lets a request with no Origin through.
 */
export async function requireOwnOrigin(): Promise<void> {
  if ((await headers()).get("origin") !== settings().publicOrigin) {
    throw new Error(
      "A request was refused because its Origin header isn't PUBLIC_ORIGIN.",
    );
  }
}
