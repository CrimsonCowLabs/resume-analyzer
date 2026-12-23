"use client";

import { useEffect, useId, type ReactNode, type RefObject } from "react";
import styles from "./confirm-dialog.module.css";

/**
 * Asks before doing something that can't be undone. Open it with `showModal()`.
 * The browser then moves the focus to the button that changes nothing, keeps it
 * inside, and gives it back when the dialog closes. Escape closes it too, except
 * once the action has started, because that would look like stopping it.
 */
export function ConfirmDialog({
  ref,
  title,
  keep,
  confirm,
  action,
  pending = false,
  problem,
  children,
}: {
  ref: RefObject<HTMLDialogElement | null>;
  title: string;
  /** What the buttons say. `keep` is the one that changes nothing. */
  keep: string;
  confirm: string;
  action: () => void;
  pending?: boolean;
  /** Why it didn't work, if it was tried. */
  problem?: string;
  /** What will happen. */
  children: ReactNode;
}) {
  const id = useId();

  // The button that had the focus was disabled in the meantime. Opening it again
  // is for browsers that close it on a second Escape, whatever we say.
  useEffect(() => {
    if (pending || !problem || !ref.current) return;
    if (ref.current.open) ref.current.querySelector("button")?.focus();
    else ref.current.showModal();
  }, [pending, problem, ref]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      className={styles.dialog}
      onCancel={(event) => pending && event.preventDefault()}
    >
      <form action={action}>
        <h2 id={`${id}-title`}>{title}</h2>
        <div id={`${id}-text`} className={styles.text}>
          {children}
        </div>
        {problem && !pending && (
          <p role="alert" className={styles.problem}>
            {problem}
          </p>
        )}
        <div className={styles.buttons}>
          <button
            type="button"
            disabled={pending}
            onClick={() => ref.current?.close()}
          >
            {keep}
          </button>
          <button type="submit" disabled={pending} className={styles.danger}>
            {confirm}
          </button>
          <p role="status">{pending && "Working on it. Please wait."}</p>
        </div>
      </form>
    </dialog>
  );
}
