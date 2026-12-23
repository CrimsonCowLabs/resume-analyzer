"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { useActionState } from "react";
import {
  browserProblem,
  usePasskeySupport,
  type BrowserProblem,
} from "../passkey-browser";
import { finishPasskeySignInAction, startPasskeySignInAction } from "./actions";
import styles from "./sign-in.module.css";

type Problem =
  | BrowserProblem
  | "rate-limited"
  | "unknown-passkey"
  | "failed"
  | undefined;

const failed =
  "We couldn’t sign you in with that passkey. Try again, or use your email address above.";

const problems: Record<NonNullable<Problem>, string> = {
  cancelled:
    "No passkey was used. Either the request was cancelled or timed out, or this device has no passkey for this site. Try again, or use your email address above.",
  "unknown-passkey":
    "That passkey doesn’t work here any more. It was probably removed in settings, so you can delete it from your device too. Use your email address above to sign in.",
  "rate-limited":
    "Passkeys have been tried too many times from your connection. Wait a while, or use your email address above.",
  "already-added": failed,
  "unsuitable-device": failed,
  "browser-failed": failed,
  failed,
};

export function PasskeySignIn() {
  const supported = usePasskeySupport();
  const [problem, action, pending] = useActionState<Problem>(async () => {
    const options = await startPasskeySignInAction();
    if (options === "rate-limited") return options;
    const form = new FormData();
    try {
      const response = await startAuthentication({ optionsJSON: options });
      form.set("response", JSON.stringify(response));
    } catch (error) {
      return browserProblem(error);
    }
    return finishPasskeySignInAction(form);
  }, undefined);

  return (
    <section aria-labelledby="passkey" className={styles.passkey}>
      <h2 id="passkey">Have a passkey?</h2>
      {supported === false ? (
        <p>
          This browser doesn&rsquo;t support passkeys. Use your email address
          above to sign in.
        </p>
      ) : (
        <>
          <p>
            If you added one in settings, you can sign in without waiting for an
            email.
          </p>
          <form action={action} className={styles.form}>
            {problem && (
              <p role="alert" className={styles.problem}>
                {problems[problem]}
              </p>
            )}
            <button type="submit" disabled={!supported || pending}>
              Sign in with a passkey
            </button>
          </form>
          <noscript>
            <p>
              Passkeys need JavaScript, which is turned off in your browser. Use
              your email address above to sign in.
            </p>
          </noscript>
        </>
      )}
    </section>
  );
}
