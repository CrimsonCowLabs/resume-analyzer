"use client";

import { useActionState, useRef } from "react";
import { BASE_PATH } from "../base-path";
import { ConfirmDialog } from "../confirm-dialog";
import { useHydrated } from "../use-hydrated";
import { deleteResumeAction } from "./actions";

const problems = {
  changed:
    "Your Resume was replaced after you opened this page, so nothing was deleted. Reload the page to see the new one.",
  failed: "Something went wrong and nothing was deleted. Try again.",
  "no-answer":
    "We lost the connection. Check yours, then reload the page to see whether your Resume is still here.",
};

export function DeleteResume({ id }: { id: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [problem, action, pending] = useActionState(async () => {
    const form = new FormData();
    form.set("resume", id);
    const result = await deleteResumeAction(form).catch(
      () => "no-answer" as const,
    );
    // Loaded as a new page, so that nothing of the Resume stays in memory.
    const go = (path: string) => window.location.replace(BASE_PATH + path);
    if (result === "deleted") go("/resume/deleted");
    else if (result === "incomplete") go("/resume/deleted?incomplete");
    else if (result === "signed-out") go("/sign-in");
    else return problems[result];
  }, undefined);

  return (
    <>
      <button
        type="button"
        disabled={!useHydrated()}
        onClick={() => dialog.current?.showModal()}
      >
        Delete Resume
      </button>
      <ConfirmDialog
        ref={dialog}
        title="Delete your Resume?"
        keep="Keep it"
        confirm="Delete permanently"
        action={action}
        pending={pending}
        problem={problem}
      >
        <p>
          This deletes your PDF and its Analysis. It is permanent, and we
          can&rsquo;t get them back for you.
        </p>
        <p>Your account and passkeys stay.</p>
      </ConfirmDialog>
    </>
  );
}
