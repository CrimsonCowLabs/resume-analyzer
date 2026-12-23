"use server";

import { redirect, RedirectType } from "next/navigation";
import { completeSignIn, requestMagicLink, signOut } from "../../accounts";

export type RequestState =
  | { step: "ask"; problem?: "invalid-email" | "rate-limited"; email?: string }
  | { step: "sent"; email: string };

export async function requestLinkAction(
  _previous: RequestState,
  form: FormData,
): Promise<RequestState> {
  const email = String(form.get("email") ?? "").trim();
  const result = await requestMagicLink(email);
  return result === "accepted"
    ? { step: "sent", email }
    : { step: "ask", problem: result, email };
}

export type LinkState = "ready" | "invalid-link" | "signups-closed";

/** Takes a form because `next dev` logs plain arguments, and links are secret. */
export async function completeSignInAction(form: FormData): Promise<LinkState> {
  const result = await completeSignIn(String(form.get("token") ?? ""));
  if (result !== "signed-in") return result;
  redirect("/resume", RedirectType.replace);
}

export async function signOutAction() {
  await signOut();
  redirect("/");
}
