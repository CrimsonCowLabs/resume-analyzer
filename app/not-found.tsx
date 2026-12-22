import type { Metadata } from "next";
import Link from "next/link";
import styles from "./page.module.css";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className={styles.intro}>
      <h1>Page not found</h1>
      <p>There&rsquo;s nothing at this address. The link may be out of date.</p>
      <p>
        <Link href="/">Go to the home page</Link>
      </p>
    </main>
  );
}
