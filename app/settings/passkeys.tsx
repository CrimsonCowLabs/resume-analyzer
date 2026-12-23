"use client";

import { startRegistration } from "@simplewebauthn/browser";
import { useActionState, useId, useRef, useState } from "react";
import { MAX_PASSKEY_NAME } from "../../accounts/passkey-name";
import type { AddingProblem } from "../../accounts/passkeys";
import {
  browserProblem,
  usePasskeySupport,
  type BrowserProblem,
} from "../passkey-browser";
import {
  finishAddingPasskeyAction,
  removePasskeyAction,
  renamePasskeyAction,
  signInAgainAction,
  startAddingPasskeyAction,
} from "./actions";
import styles from "./settings.module.css";

type Passkey = { id: string; name: string; added: string };

const INVALID_NAME = `Enter a name of up to ${MAX_PASSKEY_NAME} characters.`;

export function Passkeys({ passkeys }: { passkeys: Passkey[] }) {
  const [message, setMessage] = useState("");
  const [removals, setRemovals] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  // Unknown until JavaScript runs, which every button here needs.
  const ready = usePasskeySupport() !== undefined;

  return (
    <section aria-labelledby="passkeys" className={styles.section}>
      <h2 id="passkeys" ref={heading} tabIndex={-1}>
        Passkeys
      </h2>
      <p>
        A passkey signs you in with your fingerprint, face or device PIN, so you
        don&rsquo;t have to wait for an email. You can always sign in by email
        as well, even if you lose every passkey.
      </p>
      <div role="status">
        {message && <p className={styles.notice}>{message}</p>}
      </div>
      {passkeys.length === 0 ? (
        <p>You have no passkeys.</p>
      ) : (
        <ul aria-label="Your passkeys" className={styles.passkeys}>
          {passkeys.map((passkey) => (
            <PasskeyRow
              key={passkey.id}
              passkey={passkey}
              ready={ready}
              onRenamed={(name) => setMessage(`Renamed to “${name}”.`)}
              onRemoved={() => {
                setMessage(
                  `“${passkey.name}” no longer signs you in, and you’re signed out on every other device. You can delete it from the device that holds it too.`,
                );
                setRemovals((count) => count + 1);
                // What had the focus is about to go.
                heading.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
      <AddPasskey
        // Starts afresh after a removal, which can make its last message untrue.
        key={removals}
        onAdded={(name) => setMessage(`“${name}” is ready to use.`)}
      />
      <noscript>
        <p>
          Turn on JavaScript in your browser to add, rename or remove passkeys.
        </p>
      </noscript>
    </section>
  );
}

function PasskeyRow({
  passkey: { id, name, added },
  ready,
  onRenamed,
  onRemoved,
}: {
  passkey: Passkey;
  ready: boolean;
  onRenamed: (name: string) => void;
  onRemoved: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [renamed, setRenamed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const [, remove, removing] = useActionState(async () => {
    const form = new FormData();
    form.set("id", id);
    await removePasskeyAction(form);
    dialog.current?.close();
    onRemoved();
  }, undefined);

  return (
    <li>
      {renaming ? (
        <RenameForm
          id={id}
          name={name}
          onDone={(newName) => {
            setRenaming(false);
            setRenamed(true);
            if (newName) onRenamed(newName);
          }}
        />
      ) : (
        <>
          <div>
            <p className={styles.name}>{name}</p>
            <p className={styles.added}>Added {added}</p>
          </div>
          <div className={styles.buttons}>
            <button
              type="button"
              disabled={!ready}
              aria-label={`Rename ${name}`}
              // Takes the focus back from the form that replaced it.
              autoFocus={renamed}
              onClick={() => setRenaming(true)}
            >
              Rename
            </button>
            <button
              type="button"
              disabled={!ready}
              aria-label={`Remove ${name}`}
              onClick={() => dialog.current?.showModal()}
            >
              Remove
            </button>
          </div>
        </>
      )}
      <dialog ref={dialog} aria-labelledby={titleId} className={styles.dialog}>
        <form action={remove}>
          <h3 id={titleId}>Remove &ldquo;{name}&rdquo;?</h3>
          <p>
            It will no longer sign you in. You&rsquo;ll also be signed out on
            every device except this one, in case a lost one is still signed in.
          </p>
          <div className={styles.buttons}>
            <button
              type="button"
              disabled={removing}
              onClick={() => dialog.current?.close()}
            >
              Keep it
            </button>
            <button type="submit" disabled={removing} className={styles.danger}>
              Remove passkey
            </button>
          </div>
        </form>
      </dialog>
    </li>
  );
}

function RenameForm({
  id,
  name,
  onDone,
}: {
  id: string;
  name: string;
  /** Called with the new name, or with nothing if it wasn't changed. */
  onDone: (newName?: string) => void;
}) {
  const fieldId = useId();
  const [state, action, pending] = useActionState(
    async (
      _previous: { name: string; problem?: "invalid-name" | "not-found" },
      form: FormData,
    ) => {
      const newName = String(form.get("name")).trim();
      form.set("id", id);
      const problem = await renamePasskeyAction(form);
      if (problem !== "renamed") return { name: newName, problem };
      onDone(newName);
      return { name: newName };
    },
    { name },
  );

  return (
    <form action={action} className={styles.form}>
      <label htmlFor={fieldId}>New name</label>
      <input
        id={fieldId}
        name="name"
        required
        maxLength={MAX_PASSKEY_NAME}
        autoComplete="off"
        autoFocus
        // React clears a form after its action, so put the name back.
        key={state.name}
        defaultValue={state.name}
        aria-describedby={state.problem && `${fieldId}-problem`}
      />
      {state.problem && (
        <p id={`${fieldId}-problem`} role="alert" className={styles.problem}>
          {state.problem === "invalid-name"
            ? INVALID_NAME
            : "This passkey has been removed. Reload the page to see the ones you have."}
        </p>
      )}
      <div className={styles.buttons}>
        <button type="submit" disabled={pending}>
          Save name
        </button>
        <button type="button" disabled={pending} onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type AddState = {
  name?: string;
  problem?: Exclude<AddingProblem, "signed-out"> | BrowserProblem;
};

const addProblems: Record<NonNullable<AddState["problem"]>, string> = {
  "invalid-name": INVALID_NAME,
  "rate-limited":
    "You’ve tried to add too many passkeys for now. Wait a while, then try again.",
  "sign-in-too-old":
    "To protect your account, you can only add a passkey within a day of signing in. Sign in again, then come back here.",
  cancelled:
    "No passkey was added, because the request was cancelled or timed out. You can try again.",
  "already-added":
    "This device or password manager already has a passkey for your account, so it doesn’t need another.",
  "unsuitable-device":
    "That device can’t be used. It has to store passkeys and check your fingerprint, face or PIN.",
  "browser-failed":
    "Your browser or device couldn’t make a passkey. Try again, or use a different device.",
  failed:
    "Something went wrong and the passkey wasn’t added. If your device saved one, delete it there, then try again.",
};

function AddPasskey({ onAdded }: { onAdded: (name: string) => void }) {
  const supported = usePasskeySupport();
  const [state, action, pending] = useActionState(
    async (_previous: AddState, form: FormData): Promise<AddState> => {
      const name = String(form.get("name")).trim();
      const options = await startAddingPasskeyAction(form);
      if (typeof options === "string") return { name, problem: options };
      try {
        const response = await startRegistration({ optionsJSON: options });
        form.set("response", JSON.stringify(response));
      } catch (error) {
        return { name, problem: browserProblem(error) };
      }
      const result = await finishAddingPasskeyAction(form);
      if (result !== "added") return { name, problem: result };
      onAdded(name);
      return {};
    },
    {},
  );

  if (supported === false) {
    return (
      <p className={styles.notice}>
        This browser doesn&rsquo;t support passkeys, so you can&rsquo;t add one
        here. You can still sign in by email.
      </p>
    );
  }
  return (
    <>
      <form action={action} className={styles.form}>
        <label htmlFor="new-name">Name for a new passkey</label>
        <p id="new-name-hint" className={styles.hint}>
          Something that tells you where it is kept, such as &ldquo;Work
          laptop&rdquo;.
        </p>
        <input
          id="new-name"
          name="name"
          required
          maxLength={MAX_PASSKEY_NAME}
          autoComplete="off"
          // React clears a form after its action, so put the name back.
          key={state.name}
          defaultValue={state.name}
          aria-invalid={state.problem === "invalid-name"}
          aria-describedby={
            state.problem ? "new-name-hint new-name-problem" : "new-name-hint"
          }
        />
        {state.problem && (
          <p id="new-name-problem" role="alert" className={styles.problem}>
            {addProblems[state.problem]}
          </p>
        )}
        <button type="submit" disabled={!supported || pending}>
          Add a passkey
        </button>
      </form>
      {state.problem === "sign-in-too-old" && (
        <form action={signInAgainAction} className={styles.form}>
          <button type="submit">Sign out and sign in again</button>
        </form>
      )}
    </>
  );
}
