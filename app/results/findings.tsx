import type { Finding, Severity } from "../../analysis";
import styles from "./results.module.css";

const severityNames: Record<Severity, string> = {
  critical: "Critical",
  warning: "Warning",
  note: "Note",
};

export const showButtonId = (index: number) => `show-finding-${index}`;

/** The Findings in the order given, which an Analysis ranks by severity. */
export function Findings({
  findings,
  selected,
  onSelect,
}: {
  findings: Finding[];
  selected: number | null;
  onSelect: (index: number | null) => void;
}) {
  if (findings.length === 0) {
    return (
      <div className={styles.clean}>
        <h2>No problems found</h2>
        <p>
          This resume passed every check we made. That&rsquo;s a good sign, not a
          guarantee, because each ATS reads resumes a little differently.
        </p>
      </div>
    );
  }

  return (
    <ol className={styles.findings}>
      {findings.map((finding, index) => (
        <li
          key={index}
          className={styles.finding}
          data-severity={finding.severity}
        >
          <p className={styles.severity}>{severityNames[finding.severity]}</p>
          <h2>{finding.title}</h2>
          <dl>
            <dt>Evidence</dt>
            <dd>{finding.evidence}</dd>
            <dt>Likely cause</dt>
            <dd>{finding.likelyCause}</dd>
            <dt>Fix</dt>
            <dd>{finding.fix}</dd>
          </dl>
          {finding.location && (
            <button
              type="button"
              id={showButtonId(index)}
              aria-pressed={selected === index}
              aria-label={`Highlight in the PDF, page ${finding.location.page}: ${finding.title}`}
              className={styles.action}
              onClick={() => onSelect(selected === index ? null : index)}
            >
              Highlight in the PDF, page {finding.location.page}
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}
