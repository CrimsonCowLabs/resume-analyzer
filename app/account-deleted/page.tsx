import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser } from "../../accounts";
import styles from "../resume/resume.module.css";

export const metadata: Metadata = {
  title: "Account deletion",
  robots: { index: false },
};

export default async function AccountDeletedPage({
  searchParams,
}: {
  searchParams: Promise<{ incomplete?: string }>;
}) {
  // It wouldn't be true for someone who has an account.
  if (await currentUser()) redirect("/settings");
  const isIncomplete = (await searchParams).incomplete !== undefined;

  return (
    <main className={styles.upload}>
      <h1>Your account is deleted</h1>
      {isIncomplete ? (
        <p role="alert" className={styles.progress}>
          Nobody can sign in to it or open your Resume here any more. But we
          couldn&rsquo;t remove everything from our disk yet. We&rsquo;ll keep
          trying until it is gone, and you don&rsquo;t need to do anything.
        </p>
      ) : (
        <p>
          Your email address, Resume, Analysis and passkeys are permanently gone,
          and you&rsquo;re signed out on every device.
        </p>
      )}
      <p>
        If you added a passkey, delete it from the device or password manager that
        holds it too. It no longer does anything.
      </p>
      <p>
        <Link href="/">Go to the home page</Link>
      </p>
    </main>
  );
}
