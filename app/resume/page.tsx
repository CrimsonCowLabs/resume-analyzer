import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "../../accounts";
import { MAX_PAGES } from "../../analysis";
import { readAnalysis, resumeIdOf } from "../../resumes";
import { freshnessOf } from "../../resumes/refresh";
import { BASE_PATH } from "../base-path";
import { Results } from "../results/results";
import { AnalysisRefresh } from "./analysis-refresh";
import { DeleteResume } from "./delete-resume";
import { Limits, NeedsJavaScript } from "./upload-notes";
import styles from "./resume.module.css";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Your Resume" };

export default async function ResumePage() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  const id = resumeIdOf(user.id);

  if (!id) {
    return (
      <main className={styles.upload}>
        <h1>Upload your Resume</h1>
        <p>
          We&rsquo;ll read it the way a Generic ATS would, then show you what
          came out and what went wrong. Only you can open it here. The{" "}
          <Link href="/privacy">privacy page</Link> says what we store.
        </p>
        <Limits />
        <UploadForm maxPages={MAX_PAGES} />
        <NeedsJavaScript />
      </main>
    );
  }

  const analysis = await readAnalysis(id);
  // It has just been replaced or deleted, so look again.
  if (!analysis) redirect("/resume");

  return (
    <main>
      <div className={styles.intro}>
        <h1>Your Resume</h1>
        <p>
          This is what a Generic ATS would read from your PDF. It&rsquo;s saved,
          so you can come back to it. You can have one Resume at a time.
        </p>
        <div className={styles.buttons}>
          <Link href="/resume/replace">Replace Resume</Link>
          <DeleteResume id={id} />
        </div>
        <AnalysisRefresh
          key={id}
          id={id}
          freshness={await freshnessOf(user.id, id, analysis)}
        />
      </div>
      <Results analysis={analysis} pdfUrl={`${BASE_PATH}/resume/${id}/pdf`} />
    </main>
  );
}
