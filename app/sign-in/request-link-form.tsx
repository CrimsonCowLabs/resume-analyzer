"use client";

import { useActionState } from "react";
import { LINK_MINUTES } from "../../accounts/link-minutes";
import { requestLinkAction, type RequestState } from "./actions";
import styles from "./sign-in.module.css";

const problems = {
  "invalid-email": "Enter a full email address, such as jo@example.com.",
  "rate-limited":
    "Too many links have been requested. Wait a while, then try again. A link we already sent still works until it expires.",
};

export function RequestLinkForm({ signupsOpen }: { signupsOpen: boolean }) {
  const [state, action, pending] = useActionState<RequestState, FormData>(
    requestLinkAction,
    { step: "ask" },
  );
  const problem = state.step === "ask" ? state.problem : undefined;

  return (
    <>
      <div role="status">
        {state.step === "sent" && (
          <div className={styles.notice}>
            <h2>Check your email</h2>
            <p>
              {signupsOpen
                ? `We're sending a sign-in link to ${state.email}.`
                : `If ${state.email} has an account, we're sending it a sign-in link.`}{" "}
              It works once and expires in {LINK_MINUTES} minutes. If it doesn&rsquo;t
              arrive, look in your spam folder or ask for another.
            </p>
          </div>
        )}
      </div>
      <form action={action} className={styles.form}>
        <label htmlFor="email">Email address</label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          // React clears a form after its action, so put the address back.
          key={state.email}
          defaultValue={state.email}
          aria-invalid={problem === "invalid-email"}
          aria-describedby={problem && "problem"}
        />
        {problem && (
          <p id="problem" role="alert" className={styles.problem}>
            {problems[problem]}
          </p>
        )}
        <button type="submit" disabled={pending}>
          {state.step === "sent" ? "Send another link" : "Email me a link"}
        </button>
      </form>
    </>
  );
}
