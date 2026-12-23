"use client";

import { unstable_rethrow } from "next/navigation";
import { useActionState, useRef } from "react";
import { ConfirmDialog } from "../confirm-dialog";
import { useHydrated } from "../use-hydrated";
import { deleteAccountAction } from "./actions";
import styles from "./settings.module.css";

const problems = {
  "other-account":
    "You’ve signed in to a different account since you opened this page, so nothing was deleted. Reload the page to see which one.",
  failed: "Something went wrong and nothing was deleted. Try again.",
  "no-answer":
    "We lost the connection. Check yours, then reload the page to see whether your account is still here.",
};

export function DeleteAccount({
  id,
  email,
  signupsOpen,
}: {
  id: string;
  email: string;
  signupsOpen: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, action, pending] = useActionState(async () => {
    const form = new FormData();
    form.set("account", id);
    try {
      return problems[await deleteAccountAction(form)];
    } catch (error) {
      // If it worked, this is Next.js on its way to another page.
      unstable_rethrow(error);
      return problems["no-answer"];
    }
  }, undefined);

  return (
    <section aria-labelledby="delete-account" className={styles.section}>
      <h2 id="delete-account">Delete your account</h2>
      <p>
        This deletes your email address, Resume, Analysis and passkeys. To delete
        only your Resume, use the button on the page that shows it.
      </p>
      <button
        type="button"
        className={styles.deleteAccount}
        disabled={!useHydrated()}
        onClick={() => dialog.current?.showModal()}
      >
        Delete account
      </button>
      <ConfirmDialog
        ref={dialog}
        title="Delete your account?"
        keep="Keep it"
        confirm="Delete permanently"
        action={action}
        pending={pending}
        problem={problem}
      >
        <p>
          This deletes the account for <strong>{email}</strong>, with:
        </p>
        <ul>
          <li>your Resume and its Analysis</li>
          <li>your passkeys</li>
          <li>your email address</li>
        </ul>
        <p>
          You&rsquo;ll be signed out on every device. It is permanent, and we
          can&rsquo;t undo it.
          {!signupsOpen &&
            " Signups are closed at the moment, so you couldn’t sign up again for now."}
        </p>
      </ConfirmDialog>
    </section>
  );
}
