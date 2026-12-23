"use client";

import { useRef, useState, type FormEvent } from "react";
import { TIME_LIMIT_SECONDS } from "../../analysis-runner/time-limit";
import { BASE_PATH } from "../base-path";
import { MAX_PDF_BYTES, MAX_PDF_MB } from "./limits";
import styles from "./resume.module.css";
import type { UploadAnswer, UploadProblem } from "./upload/route";

const RESUME = `${BASE_PATH}/resume`;

const problems = (maxPages: number): Record<UploadProblem, string> => ({
  "not-a-pdf":
    "This isn’t a PDF, whatever its name says. Export your resume as a PDF, then upload that.",
  damaged:
    "This PDF is damaged, so we can’t read it. Export it again from the program you made it in.",
  "password-protected":
    "This PDF is password-protected. Save a copy without a password, then upload that.",
  "too-many-pages": `This PDF has more than ${maxPages} pages. Upload a shorter version.`,
  "too-large": `This file is larger than ${MAX_PDF_MB} MB. Smaller images usually make a PDF smaller.`,
  "too-slow": `Reading this PDF took more than ${TIME_LIMIT_SECONDS} seconds, so we stopped. Export it again, or try a simpler layout.`,
  crashed:
    "Something in this PDF stopped us from reading it. Export it again, or try a simpler layout.",
  busy: "We’re analysing other people’s resumes at the moment. Try again in a minute.",
  "rate-limited":
    "You’ve uploaded too many files for now. Wait a while, then try again.",
  "already-has-one":
    "You already have a Resume here, so we didn’t keep this one. You can have one at a time, and replacing it isn’t possible yet.",
  "already-uploading":
    "Your last upload is still being analysed. Wait a moment, then reload this page.",
  "signed-out": "You’ve been signed out. Sign in again to upload your Resume.",
  failed: "Something went wrong and your Resume wasn’t saved. Try again.",
});

type State =
  | { step: "choose"; problem?: UploadProblem | "no-file" | "no-answer" }
  | { step: "uploading" | "analysing" };

export function UploadForm({ maxPages }: { maxPages: number }) {
  const [state, setState] = useState<State>({ step: "choose" });
  const input = useRef<HTMLInputElement>(null);
  const problem = state.step === "choose" ? state.problem : undefined;
  const messages = {
    ...problems(maxPages),
    "no-file": "Choose a PDF first.",
    "no-answer":
      "We lost the connection. Check yours, then reload this page to see whether your Resume arrived.",
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (state.step !== "choose") return;
    const file = input.current?.files?.[0];
    if (!file) return setState({ step: "choose", problem: "no-file" });
    if (file.size > MAX_PDF_BYTES) {
      return setState({ step: "choose", problem: "too-large" });
    }

    setState({ step: "uploading" });
    try {
      const response = await fetch(`${RESUME}/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/pdf" },
        body: file,
      });
      // The response starts when the whole PDF has arrived.
      if (response.ok) setState({ step: "analysing" });
      const answer: UploadAnswer = await response.json();
      if (answer.problem) {
        setState({ step: "choose", problem: answer.problem });
      } else {
        // The same address now shows the Analysis. It is loaded as a new page, so
        // that screen readers announce it and start at its top.
        window.location.reload();
      }
    } catch {
      setState({ step: "choose", problem: "no-answer" });
    }
  }

  return (
    <form onSubmit={submit} className={styles.form}>
      <label htmlFor="pdf">Your resume as a PDF</label>
      <input
        ref={input}
        id="pdf"
        type="file"
        accept="application/pdf,.pdf"
        disabled={state.step !== "choose"}
        aria-describedby={problem ? "limits problem" : "limits"}
      />
      {problem && (
        <div id="problem" role="alert" className={styles.problem}>
          <p>{messages[problem]}</p>
          {problem === "already-has-one" && (
            <p>
              <a href={RESUME}>See your Resume</a>
            </p>
          )}
          {problem === "signed-out" && (
            <p>
              <a href={`${BASE_PATH}/sign-in`}>Sign in</a>
            </p>
          )}
        </div>
      )}
      <button type="submit" disabled={state.step !== "choose"}>
        Upload and analyse
      </button>
      <div role="status">
        {state.step !== "choose" && (
          <p className={styles.progress}>
            {state.step === "uploading"
              ? "Step 1 of 2: uploading your Resume"
              : `Step 2 of 2: analysing your Resume. This can take up to ${TIME_LIMIT_SECONDS} seconds.`}
          </p>
        )}
      </div>
    </form>
  );
}
