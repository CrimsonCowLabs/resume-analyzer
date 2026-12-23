import type { Field, ParsedProfile } from "../../analysis";
import styles from "./results.module.css";

const statusNames: Record<Field["status"], string> = {
  found: "Found",
  uncertain: "Uncertain",
  missing: "Missing",
};

/**
 * What a Generic ATS would record. Values come from a PDF and are untrusted, so
 * even links are shown as plain text. `profile` is missing from an Analysis that
 * was saved before there was one.
 */
export function ParsedProfileView({ profile }: { profile?: ParsedProfile }) {
  if (!profile) {
    return (
      <p>
        This Analysis was made before we added the Parsed Profile, so it
        doesn&rsquo;t have one. Its Findings and Extracted Text still work.
      </p>
    );
  }

  const { name, email, phone, location, links } = profile.contact;
  return (
    <div className={styles.profile}>
      <p>
        What a Generic ATS would record from the Extracted Text. We mark what is
        uncertain or missing, and don&rsquo;t guess or correct anything.
      </p>
      <section aria-labelledby="contact-details">
        <h2 id="contact-details">Contact details</h2>
        <dl className={styles.fields}>
          <FieldRow label="Name" values={[name]} />
          <FieldRow label="Email" values={[email]} />
          <FieldRow label="Phone" values={[phone]} />
          <FieldRow label="Location" values={[location]} />
          <FieldRow label="Links" values={links} />
        </dl>
      </section>
    </div>
  );
}

/** A field with any number of values. It is missing when there are none. */
function FieldRow({
  label,
  values,
}: {
  label: string;
  values: readonly Field[];
}) {
  const shown: readonly Field[] =
    values.length > 0 ? values : [{ status: "missing" }];
  return (
    <div>
      <dt>{label}</dt>
      {shown.map((field, index) => (
        <dd key={index}>
          <span className={styles.status} data-status={field.status}>
            {statusNames[field.status]}
          </span>{" "}
          {field.status !== "missing" && (
            <span className={styles.value}>{field.value}</span>
          )}
          {field.status === "uncertain" && (
            <span className={styles.reason}> {field.reason}</span>
          )}
        </dd>
      ))}
    </div>
  );
}
