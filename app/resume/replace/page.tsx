import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "../../../accounts";
import { MAX_PAGES } from "../../../analysis";
import { resumeIdOf } from "../../../resumes";
import styles from "../resume.module.css";
import { UploadForm } from "../upload-form";
import { Limits, NeedsJavaScript } from "../upload-notes";

export const metadata: Metadata = { title: "Replace your Resume" };

export default async function ReplacePage() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  const id = resumeIdOf(user.id);
  if (!id) redirect("/resume");

  return (
    <main className={styles.upload}>
      <h1>Replace your Resume</h1>
      <p>
        Your current Resume stays until the new one has been analysed and saved.
        Then it&rsquo;s deleted permanently. Or you can{" "}
        <Link href="/resume">go back to your current Resume</Link>.
      </p>
      <Limits />
      <UploadForm maxPages={MAX_PAGES} replaces={id} />
      <NeedsJavaScript />
    </main>
  );
}
