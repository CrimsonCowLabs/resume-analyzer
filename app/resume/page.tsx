import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "../../accounts";
import { MAX_PAGES } from "../../analysis";
import { readAnalysis, resumeIdOf } from "../../resumes";
import { BASE_PATH } from "../base-path";
import { Results } from "../results/results";
import { MAX_PDF_MB } from "./limits";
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
        <ul id="limits">
          <li>PDF files only</li>
          <li>Up to {MAX_PDF_MB} MB</li>
          <li>Up to {MAX_PAGES} pages</li>
          <li>No password protection</li>
        </ul>
        <UploadForm maxPages={MAX_PAGES} />
        <noscript>
          <p>Turn on JavaScript in your browser to upload your Resume.</p>
        </noscript>
      </main>
    );
  }

  return (
    <main>
      <div className={styles.intro}>
        <h1>Your Resume</h1>
        <p>
          This is what a Generic ATS would read from your PDF. It&rsquo;s saved,
          so you can come back to it. You can have one Resume at a time, and
          replacing or deleting it isn&rsquo;t possible yet.
        </p>
      </div>
      <Results
        analysis={await readAnalysis(id)}
        pdfUrl={`${BASE_PATH}/resume/${id}/pdf`}
      />
    </main>
  );
}
