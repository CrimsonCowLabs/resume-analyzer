import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { AccountNav } from "./account-nav";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Resume Analyzer", template: "%s | Resume Analyzer" },
  description:
    "See what an applicant tracking system would read from your resume PDF, what went wrong and how to fix it.",
};

export default async function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Every page must be rendered per request to carry its own CSP nonce.
  await connection();

  return (
    <html lang="en">
      <body>
        <header className="site-header">
          <span className="wordmark">Resume Analyzer</span>
          <AccountNav />
        </header>
        {children}
        <footer className="site-footer">
          <p>No analytics. No tracking.</p>
          <Link href="/privacy">Privacy</Link>
          <a href="https://github.com/CrimsonCowLabs/resume-analyzer">
            Source code on GitHub
          </a>
        </footer>
      </body>
    </html>
  );
}
