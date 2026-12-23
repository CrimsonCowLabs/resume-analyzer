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
  const { findings, extractedText, parsedProfile, pages } = analysis;
  const [selected, setSelected] = useState<number | null>(null);
  const finding = selected === null ? undefined : findings[selected];

  return (
    <div className={styles.results}>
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
        key={pdfUrl}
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
