"use client";

import Link from "next/link";
import { useActionState } from "react";
import { LINK_MINUTES } from "../../../accounts/link-minutes";
import { completeSignInAction, type LinkState } from "../actions";
import styles from "../sign-in.module.css";

/**
 * Email scanners open links, so opening one does nothing until this button is
 * pressed. The token is after the #, where only the browser can see it.
 */
export function ConfirmSignIn() {
  const [state, action, pending] = useActionState<LinkState, FormData>(
    (_previous, form) => {
      form.set("token", window.location.hash.slice(1));
      return completeSignInAction(form);
    },
    "ready",
  );

  if (state === "ready") {
    return (
      <>
        <h1>Finish signing in</h1>
        <p>Press the button to sign in to Resume Analyzer on this device.</p>
        <form action={action} className={styles.form}>
          <button type="submit" disabled={pending}>
            Sign in
          </button>
        </form>
      </>
    );
  }
  return (
    <div role="alert" className={styles.main}>
      {state === "invalid-link" ? (
        <>
          <h1>This link no longer works</h1>
          <p>
            It has expired or has already been used. Each link works once, for{" "}
            {LINK_MINUTES} minutes.
          </p>
          <p>
            <Link href="/sign-in">Get a new link</Link>
          </p>
        </>
      ) : (
        <>
          <h1>Signups are closed</h1>
          <p>
            They closed after this link was sent, so we can&rsquo;t create your
            account at the moment.
          </p>
          <p>
            <Link href="/">Go to the home page</Link>
          </p>
        </>
      )}
    </div>
  );
}
