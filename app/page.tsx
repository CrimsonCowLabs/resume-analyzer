import Link from "next/link";
import styles from "./page.module.css";

export default function LandingPage() {
  return (
    <main>
      <section className={styles.intro}>
        <h1>See what a machine reads in your resume</h1>
        <p>
          Most employers feed your resume into an applicant tracking system
          (ATS) before a person sees it. Resume Analyzer shows you what comes
          out the other side, what went wrong and how to fix it.
        </p>
        <p>
          <Link href="/resume">Upload your resume</Link>
        </p>
        <p>
          <Link href="/sample">See a Sample Analysis</Link>
        </p>
        <p className={styles.status}>
          Uploading needs an account. We&rsquo;re still building some parts, so
          the Parsed Profile has only your contact details, and you can&rsquo;t
          replace or delete your upload yet.
        </p>
      </section>

      <section aria-labelledby="example" className={styles.example}>
        <h2 id="example">The same resume, seen twice</h2>
        <div className={styles.comparison}>
          <figure>
            <figcaption>What you made</figcaption>
            <div className={styles.paper}>
              <p className={styles.name}>Jo Sample</p>
              <div className={styles.columns}>
                <div>
                  <p className={styles.label}>Experience</p>
                  <p>
                    <strong>Warehouse Lead</strong>
                    <br />
                    Example Goods
                    <br />
                    2019 to 2023
                  </p>
                </div>
                <div>
                  <p className={styles.label}>Contact</p>
                  <p>jo@example.com</p>
                  <p className={styles.label}>Skills</p>
                  <p>
                    Scheduling
                    <br />
                    Forklift
                  </p>
                </div>
              </div>
            </div>
          </figure>
          <figure>
            <figcaption>What a machine might read</figcaption>
            <p className={styles.machine}>
              Jo Sample
              <br />
              Experience <mark>Contact</mark>
              <br />
              Warehouse Lead <mark>jo@example.com</mark>
              <br />
              Example Goods <mark>Skills</mark>
              <br />
              2019 to 2023 <mark>Scheduling</mark>
              <br />
              <mark>Forklift</mark>
            </p>
          </figure>
        </div>
        <p className={styles.note}>
          Two columns look tidy on the page, but here they were read straight
          across, so the contact details and skills landed in the middle of a
          job. This resume is made up.
        </p>
      </section>

      <section aria-labelledby="results" className={styles.results}>
        <h2 id="results">What you&rsquo;ll get</h2>
        <div className={styles.parts}>
          <div>
            <h3>Findings</h3>
            <p>
              Specific problems in how your resume is read, most serious first.
              Each one shows the evidence, the likely cause and a fix.
            </p>
          </div>
          <div>
            <h3>Extracted Text</h3>
            <p>
              The raw text a machine reads out of your PDF, in the order it
              reads it, mistakes included.
            </p>
          </div>
          <div>
            <h3>Parsed Profile</h3>
            <p>
              The fields a Generic ATS would fill in from that text, such as your
              name, email, jobs and skills. Anything missing or uncertain is marked,
              not guessed.
            </p>
          </div>
        </div>
      </section>

      <section aria-labelledby="generic-ats" className={styles.generic}>
        <h2 id="generic-ats">A Generic ATS, not a named vendor</h2>
        <p>
          Employers use many different systems, and each reads resumes a little
          differently. Resume Analyzer models one typical system, a Generic ATS.
          It doesn&rsquo;t reproduce any vendor&rsquo;s product, so treat the
          results as a good guide and not a guarantee.
        </p>
        <p>
          You won&rsquo;t get an overall score either. A single number
          can&rsquo;t tell you what to change.
        </p>
      </section>
    </main>
  );
}
