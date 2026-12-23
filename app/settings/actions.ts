"use server";

import { refresh } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { signOut } from "../../accounts";
import { deleteAccount } from "../../accounts/delete-account";
import {
  finishAddingPasskey,
  removePasskey,
  renamePasskey,
  startAddingPasskey,
} from "../../accounts/passkeys";

// These take forms because `next dev` logs plain arguments.
const text = (form: FormData, name: string) => String(form.get(name) ?? "");

export async function startAddingPasskeyAction(form: FormData) {
  const result = await startAddingPasskey(text(form, "name"));
  if (result === "signed-out") redirect("/sign-in");
  return result;
}

export async function finishAddingPasskeyAction(form: FormData) {
  const result = await finishAddingPasskey(
    text(form, "name"),
    text(form, "response"),
  );
  if (result === "signed-out") redirect("/sign-in");
  if (result === "added") refresh();
  return result;
}

export async function renamePasskeyAction(form: FormData) {
  const result = await renamePasskey(text(form, "id"), text(form, "name"));
  if (result === "signed-out") redirect("/sign-in");
  if (result === "renamed") refresh();
  return result;
}

export async function removePasskeyAction(form: FormData) {
  const result = await removePasskey(text(form, "id"));
  if (result === "signed-out") redirect("/sign-in");
  refresh();
}

export async function signInAgainAction() {
  await signOut();
  redirect("/sign-in");
}

/** Takes the id of the account that the User was asked about. */
export async function deleteAccountAction(
  form: FormData,
): Promise<"other-account" | "failed"> {
  const result = await deleteAccount(text(form, "account")).catch(
    (error: unknown) => {
      console.error("An account could not be deleted:", error);
      return "failed" as const;
    },
  );
  if (result === "signed-out") redirect("/sign-in");
  if (result === "other-account" || result === "failed") return result;
  redirect(
    result === "deleted" ? "/account-deleted" : "/account-deleted?incomplete",
    RedirectType.replace,
  );
}
