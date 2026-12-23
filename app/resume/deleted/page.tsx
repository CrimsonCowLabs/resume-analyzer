import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "../../../accounts";
import { resumeIdOf } from "../../../resumes";
import styles from "../resume.module.css";

export const metadata: Metadata = { title: "Resume deletion" };

export default async function ResumeDeletedPage({
  searchParams,
}: {
  searchParams: Promise<{ incomplete?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  if (resumeIdOf(user.id)) redirect("/resume");
  const isIncomplete = (await searchParams).incomplete !== undefined;

  return (
    <main className={styles.upload}>
      <h1>{isIncomplete ? "Not everything is gone yet" : "Your Resume is deleted"}</h1>
      {isIncomplete ? (
        <p role="alert" className={styles.progress}>
          Your Resume is no longer part of your account and nobody can open it
          here. But we couldn&rsquo;t remove all of it from our disk yet.
          We&rsquo;ll keep trying until it is gone, and you don&rsquo;t need to
          do anything.
        </p>
      ) : (
        <p>The PDF and its Analysis are permanently gone. Your account stays.</p>
      )}
      <ul>
        <li>
          <Link href="/resume">Upload another Resume</Link>
        </li>
        <li>
          <Link href="/settings">Go to settings</Link>, where you can delete your
          account too
        </li>
      </ul>
    </main>
  );
}
