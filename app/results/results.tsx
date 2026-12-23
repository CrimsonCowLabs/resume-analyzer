"use client";

import { useState } from "react";
import type { SavedAnalysis } from "../../resumes";
import { ExtractedText } from "./extracted-text";
import { Findings, showButtonId } from "./findings";
import { ParsedProfileView } from "./parsed-profile";
import { PdfViewer } from "./pdf-viewer";
import styles from "./results.module.css";
import { Tabs } from "./tabs";

/** An Analysis beside the PDF it was made from. */
export function Results({
  analysis,
  pdfUrl,
}: {
  analysis: SavedAnalysis;
  pdfUrl: string;
}) {
  const { findings, extractedText, parsedProfile, pages, seemsEnglish } = analysis;
  const [selected, setSelected] = useState<number | null>(null);
  const [shown, setShown] = useState(analysis);
  if (shown !== analysis) {
    // It has been made again, so the same number may be another Finding.
    setShown(analysis);
    setSelected(null);
  }
  const finding = selected === null ? undefined : findings[selected];

  return (
    <div className={styles.results}>
      {seemsEnglish === false && (
        <section aria-labelledby="language-note" className={styles.languageNote}>
          <h2 id="language-note">This resume doesn&rsquo;t seem to be in English</h2>
          <p>
            We only know how to read English resumes, so the Parsed Profile may be
            wrong. We also skipped the checks of your name, section headings and
            job dates. The Extracted Text isn&rsquo;t affected.
          </p>
        </section>
      )}
      <Tabs
        label="Analysis"
        tabs={[
          {
            id: "findings",
            label: `Findings (${findings.length})`,
            content: (
              <Findings
                findings={findings}
                selected={selected}
                onSelect={setSelected}
              />
            ),
          },
          {
            id: "extracted-text",
            label: "Extracted Text",
            content: <ExtractedText text={extractedText} />,
          },
          {
            id: "parsed-profile",
            label: "Parsed Profile",
            content: <ParsedProfileView profile={parsedProfile} />,
          },
        ]}
      />
      <PdfViewer
        // Drawing starts again only if the pages aren't what they were.
        key={JSON.stringify([pdfUrl, pages])}
        url={pdfUrl}
        pages={pages}
        highlight={
          finding?.location && { ...finding.location, label: finding.title }
        }
        onReturn={() => {
          if (selected !== null) {
            document.getElementById(showButtonId(selected))?.focus();
          }
        }}
      />
    </div>
  );
}
