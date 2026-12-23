import type { Metadata } from "next";
import styles from "./privacy.module.css";

export const metadata: Metadata = {
  title: "Privacy",
  description:
    "What Resume Analyzer stores, who could see it and how to remove it.",
};

export default function PrivacyPage() {
  return (
    <main className={styles.main}>
      <div>
        <h1>Privacy</h1>
        <p>
          A resume says a lot about you. Here is what we store, who could see it
          and how to remove it. This page is about Resume Analyzer only, not the
          rest of the website it is part of.
        </p>
        <p className={styles.notice}>
          The 90-day cleanup isn&rsquo;t running yet. We&rsquo;re still building it.
          This page describes how it will work.
        </p>
      </div>

      <section aria-labelledby="stored">
        <h2 id="stored">What we store</h2>
        <ul>
          <li>
            <strong>Your email address.</strong> It is how you sign in.
          </li>
          <li>
            <strong>Your passkeys, if you add any.</strong> We store the public
            half of each one, its name and a few technical details. We never
            get the secret half.
          </li>
          <li>
            <strong>One Resume.</strong> This is the PDF you upload. When you
            replace it, the old one is deleted as soon as the new one has been
            analysed and saved.
          </li>
          <li>
            <strong>Its Analysis.</strong> This is what we read from your
            Resume, so it includes personal details such as your name and work
            history.
          </li>
          <li>
            <strong>When you joined and signed in.</strong> We use your last
            sign-in to decide when to delete a forgotten Resume. Records of
            earlier sign-ins can stay until you delete your account.
          </li>
        </ul>
        <p>
          Your Resume is uploaded to us, then stored and analysed on our server.
          That is how you can come back to it from any device. We don&rsquo;t
          keep a PDF that we couldn&rsquo;t analyse when you uploaded it.
        </p>
        <p>
          If our rules have improved since your last visit, opening your Analysis
          makes us analyse your stored Resume again. The new Analysis takes the
          place of the old one. If that fails, we keep both your Resume and the
          old Analysis, and count the tries so that we can stop.
        </p>
        <p>
          Signing in sets one cookie, which keeps you signed in for up to 30
          days. Adding a passkey or signing in with one sets another, which
          matches your device&rsquo;s answer to your request and lasts 5
          minutes.
        </p>
        <p>
          To prevent abuse, we count requests for sign-in links by email address
          and by internet (IP) address. We count attempts to add or use a passkey
          by IP address, and uploads by account. We store a scrambled code for
          each, not the address or account itself. A code normally counts for an
          hour and is deleted the next time anyone asks for a link, adds or uses
          a passkey, or uploads a PDF. Deleting your account doesn&rsquo;t remove
          these codes any sooner, because that would let someone get around the
          limits.
        </p>
        <p>
          If something goes wrong, our server&rsquo;s logs can include your IP
          address.
        </p>
        <p>
          If you ask for a link and don&rsquo;t use it, or start adding a passkey
          and don&rsquo;t finish, we keep your email address with that request.
          It is deleted when you delete your account, or when someone next uses
          a link or a passkey after yours has expired.
        </p>
      </section>

      <section aria-labelledby="who">
        <h2 id="who">Who could see it</h2>
        <p>Other people who use the site can&rsquo;t open your Resume or its Analysis.</p>
        <ul>
          <li>
            <strong>The person who runs this site</strong> could technically
            open stored PDFs, and everything else listed above.
          </li>
          <li>
            <strong>Cloudflare</strong> sits between you and our server. All
            traffic passes through it, including your Resume when you upload or
            view it.
          </li>
          <li>
            <strong>Resend</strong> sends our emails, so it handles your email
            address and what those emails say.
          </li>
        </ul>
      </section>

      <section aria-labelledby="not-done">
        <h2 id="not-done">What we don&rsquo;t do</h2>
        <ul>
          <li>There is no analytics or tracking.</li>
          <li>
            No Resume is sent to an AI service. Fixed rules on our server do the
            analysis.
          </li>
          <li>
            Our app&rsquo;s logs never include what your Resume says, its file
            name or your sign-in links.
          </li>
        </ul>
      </section>

      <section aria-labelledby="remove">
        <h2 id="remove">How to remove it</h2>
        <h3>Delete your Resume</h3>
        <p>
          You can delete your Resume whenever you like, on the page that shows
          it. The PDF and its Analysis are removed immediately and permanently.
          Your account stays.
        </p>
        <h3>Remove a passkey</h3>
        <p>
          You can remove a passkey in your settings. What we store about it is
          deleted immediately, and you&rsquo;re signed out on your other devices.
          The secret half stays on your device until you delete it there.
        </p>
        <h3>Delete your account</h3>
        <p>
          You can do this in your settings. It immediately and permanently
          removes your account, with your email address, Resume, Analysis and
          passkeys, and signs you out everywhere. It can&rsquo;t take back emails
          that Resend has already handled.
        </p>
        <h3>What deleting can&rsquo;t reach</h3>
        <p>
          We remove your files and erase your details from our database. As with
          anything deleted from a computer, someone who had our server&rsquo;s
          disk and special tools might still find traces, until the space is used
          again. If a file can&rsquo;t be removed straight away, we tell you and
          keep trying until it is gone.
        </p>
        <h3>If you stop signing in</h3>
        <p>
          We delete your Resume and its Analysis 90 days after your last
          sign-in. We email you 7 days before, and signing in keeps them. If
          that email goes out late, we wait until 7 days after it was sent. Your
          account stays until you delete it.
        </p>
        <h3>Backups</h3>
        <p>
          Any backups we make leave out Resumes and Analyses, so a deleted one
          can&rsquo;t come back. A backup can include account details, so your
          email address could stay in an older one after you delete your
          account.
        </p>
      </section>
    </main>
  );
}
