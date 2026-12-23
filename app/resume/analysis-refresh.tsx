"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { TIME_LIMIT_SECONDS } from "../../analysis-runner/time-limit";
import type { Freshness } from "../../resumes/refresh";
import { BASE_PATH } from "../base-path";
import { useHydrated } from "../use-hydrated";
import type { RefreshAnswer } from "./refresh/route";
import styles from "./resume.module.css";

const RESUME = `${BASE_PATH}/resume`;
const BUSY_WAIT_SECONDS = 15;

type Progress = "running" | "no-answer" | RefreshAnswer["result"];

/**
 * Has the Analysis below made again if it is due, and says how that is going. The
 * old one can be read in the meantime. The new one then takes its place without
 * loading the page again, so the User keeps their tab and their place.
 */
export function AnalysisRefresh({
  id,
  freshness,
}: {
  id: string;
  freshness: Freshness;
}) {
  const router = useRouter();
  const [progress, setProgress] = useState<Progress>("running");
  const isDue = freshness === "due";
  /** Whether it was due when the page was opened, so that something was said. */
  const [wasDue] = useState(isDue);
  const isHydrated = useHydrated();
  const isDone = wasDue && freshness === "current";
  const focused = useRef<Element | null>(null);

  useEffect(() => {
    if (!isDue) return;
    const left = new AbortController();
    async function refresh() {
      for (;;) {
        const result = await ask(id, left.signal);
        if (left.signal.aborted) return;
        setProgress(result);
        if (result === "current") {
          focused.current = document.activeElement;
          router.refresh();
        }
        if (result !== "busy") return;
        await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_SECONDS * 1000));
        if (left.signal.aborted) return;
      }
    }
    void refresh();
    return () => left.abort();
  }, [id, isDue, router]);

  // The new Analysis may lack the button that had the focus.
  useEffect(() => {
    const isLost = document.activeElement === document.body;
    if (isDone && isLost && focused.current?.isConnected === false) {
      document.querySelector<HTMLElement>("[role=tabpanel]:not([hidden])")?.focus();
    }
  }, [isDone]);

  if (freshness === "gave-up") {
    return (
      <div className={styles.outdated}>
        <OutOfDate />
      </div>
    );
  }
  if (!wasDue) return null;
  return (
    <>
      <noscript>
        <p className={styles.outdated}>
          Our rules have improved since this Analysis was made, so it may be out of
          date. Turn on JavaScript in your browser to update it.
        </p>
      </noscript>
      <div role="status">
        {isHydrated && (
          <div className={progress === "failed" ? styles.outdated : styles.progress}>
            {isDone ? (
              <p>Your Analysis is now up to date with our latest rules.</p>
            ) : (
              <Message progress={progress} />
            )}
          </div>
        )}
      </div>
    </>
  );
}

async function ask(id: string, signal: AbortSignal): Promise<Progress> {
  try {
    const query = new URLSearchParams({ resume: id });
    const response = await fetch(`${RESUME}/refresh?${query}`, {
      method: "POST",
      signal,
    });
    const answer: RefreshAnswer = await response.json();
    return answer.result;
  } catch {
    return "no-answer";
  }
}

function Message({ progress }: { progress: Progress }) {
  switch (progress) {
    case "running":
    case "current":
      return (
        <p>
          Our rules have improved since your last visit, so we&rsquo;re analysing
          your Resume again. This can take up to {TIME_LIMIT_SECONDS} seconds. You
          can read the old Analysis in the meantime.
        </p>
      );
    case "busy":
      return (
        <p>
          Our rules have improved since your last visit, but we&rsquo;re too busy to
          analyse your Resume again right now. We&rsquo;ll keep trying while this
          page is open. Until then, this is your old Analysis.
        </p>
      );
    case "failed":
      return <OutOfDate />;
    case "changed":
      return (
        <p>
          We stopped updating this Analysis, because its Resume is being replaced or
          deleted, or already has been. <a href={RESUME}>See what you have now</a>
        </p>
      );
    case "signed-out":
      return (
        <p>
          You&rsquo;ve been signed out, so we couldn&rsquo;t update this Analysis.{" "}
          <a href={`${BASE_PATH}/sign-in`}>Sign in</a>
        </p>
      );
    case "no-answer":
      return (
        <p>
          We lost the connection while updating this Analysis, so it may be out of
          date. Check yours, then <a href={RESUME}>load this page again</a>.
        </p>
      );
  }
}

const OutOfDate = () => (
  <p>
    <strong>This Analysis may be out of date.</strong> Our rules have improved since
    it was made, but we couldn&rsquo;t analyse your Resume with them. To get an
    up-to-date Analysis, export your resume as a PDF again and replace this one.
  </p>
);
