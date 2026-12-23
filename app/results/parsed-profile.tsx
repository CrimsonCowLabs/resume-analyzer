import type { ReactNode } from "react";
import type { Field } from "../../analysis";
import type { SavedProfile } from "../../resumes";
import styles from "./results.module.css";

const statusNames: Record<Field["status"], string> = {
  found: "Found",
  uncertain: "Uncertain",
  missing: "Missing",
};

/**
 * What a Generic ATS would record. Values come from a PDF and are untrusted, so
 * even links are shown as plain text. An Analysis that was saved by an older version
 * can lack `profile`, or everything in it but the contact details.
 */
export function ParsedProfileView({ profile }: { profile?: SavedProfile }) {
  if (!profile) {
    return (
      <p>
        This Analysis was made before we added the Parsed Profile, so it
        doesn&rsquo;t have one. Its Findings and Extracted Text still work.
      </p>
    );
  }

  const { contact, work, education, skills, otherSections } = profile;
  const { name, email, phone, location, links } = contact;
  return (
    <div className={styles.profile}>
      <p>
        What a Generic ATS would record from the Extracted Text. We mark what is
        uncertain or missing, and don&rsquo;t guess or correct anything.
      </p>
      <Section id="contact-details" title="Contact details">
        <dl className={styles.fields}>
          <FieldRow label="Name" values={[name]} />
          <FieldRow label="Email" values={[email]} />
          <FieldRow label="Phone" values={[phone]} />
          <FieldRow label="Location" values={[location]} />
          <FieldRow label="Links" values={links} />
        </dl>
      </Section>

      {!work && (
        <p>
          This Analysis was made before we added work, education and skills, so
          it has only contact details.
        </p>
      )}
      {work && (
        <Section id="work" title="Work">
          {work.length === 0 && <NothingFound what="jobs" />}
          {work.map(({ title, employer, startDate, endDate, description }, index) => (
            <div key={index} className={styles.entry}>
              <h3>
                Job {index + 1} of {work.length}
              </h3>
              <dl className={styles.fields}>
                <FieldRow label="Job title" values={[title]} />
                <FieldRow label="Employer" values={[employer]} />
                <FieldRow label="Start date" values={[startDate]} />
                <FieldRow label="End date" values={[endDate]} />
                <FieldRow label="Description" values={[description]} />
              </dl>
            </div>
          ))}
        </Section>
      )}
      {education && (
        <Section id="education" title="Education">
          {education.length === 0 && <NothingFound what="schools or degrees" />}
          {education.map(({ school, degree, dates }, index) => (
            <div key={index} className={styles.entry}>
              <h3>
                Education {index + 1} of {education.length}
              </h3>
              <dl className={styles.fields}>
                <FieldRow label="School" values={[school]} />
                <FieldRow label="Degree" values={[degree]} />
                <FieldRow label="Dates" values={[dates]} />
              </dl>
            </div>
          ))}
        </Section>
      )}
      {skills && (
        <Section id="skills" title="Skills">
          {skills.length === 0 ? (
            <NothingFound what="skills" />
          ) : (
            <ul className={styles.skills}>
              {skills.map((skill, index) => (
                <li key={index}>
                  <FieldValue field={skill} />
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      {otherSections && otherSections.length > 0 && (
        <Section id="other-sections" title="Other sections">
          <dl className={styles.fields}>
            {otherSections.map(({ heading, text }, index) => (
              <FieldRow key={index} label={heading} values={[text]} />
            ))}
          </dl>
        </Section>
      )}
    </div>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

function NothingFound({ what }: { what: string }) {
  return (
    <p className={styles.nothing}>
      <Status status="missing" /> No {what} under a heading that we recognise.
    </p>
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
          <FieldValue field={field} />
        </dd>
      ))}
    </div>
  );
}

function FieldValue({ field }: { field: Field }) {
  return (
    <>
      <Status status={field.status} />{" "}
      {field.status !== "missing" && (
        <span className={styles.value}>{field.value}</span>
      )}
      {field.status === "uncertain" && (
        <span className={styles.reason}> {field.reason}</span>
      )}
    </>
  );
}

function Status({ status }: { status: Field["status"] }) {
  return (
    <span className={styles.status} data-status={status}>
      {statusNames[status]}
    </span>
  );
}
