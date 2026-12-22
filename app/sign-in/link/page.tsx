import type { Metadata } from "next";
import styles from "../sign-in.module.css";
import { ConfirmSignIn } from "./confirm-sign-in";

export const metadata: Metadata = {
  title: "Finish signing in",
  robots: { index: false },
};

export default function LinkPage() {
  return (
    <main className={styles.main}>
      <ConfirmSignIn />
      <noscript>
        <p className={styles.notice}>
          Turn on JavaScript in your browser to finish signing in.
        </p>
      </noscript>
    </main>
  );
}
