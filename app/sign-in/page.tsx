import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentUser, signupsOpen } from "../../accounts";
import { PasskeySignIn } from "./passkey-sign-in";
import { RequestLinkForm } from "./request-link-form";
import styles from "./sign-in.module.css";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignInPage() {
  if (await currentUser()) redirect("/resume");
  const open = signupsOpen();

  return (
    <main className={styles.main}>
      <h1>{open ? "Sign in or sign up" : "Sign in"}</h1>
      {open ? (
        <p>
          Enter your email address and we&rsquo;ll send you a link that signs
          you in. If you&rsquo;re new, it creates your account too. There&rsquo;s
          no password.
        </p>
      ) : (
        <p className={styles.notice}>
          Signups are closed at the moment, so we can&rsquo;t create new
          accounts. If you already have one, you can still sign in.
        </p>
      )}
      <p>
        Before you give us your email address, you can read{" "}
        <Link href="/privacy">what we store and who could see it</Link>.
      </p>
      <RequestLinkForm signupsOpen={open} />
      <PasskeySignIn />
    </main>
  );
}
