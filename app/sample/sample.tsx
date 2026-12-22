import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ReactNode } from "react";
import { analyse, type Analysis } from "../../analysis";
import { BASE_PATH } from "../base-path";
import { Results } from "../results/results";
import styles from "./sample.module.css";

type SampleName = "sample-resume" | "sample-resume-fixed";

// The same PDF always gives the same Analysis, so each is worked out only once.
const analyses = new Map<SampleName, Promise<Analysis>>();

function analysisOf(name: SampleName): Promise<Analysis> {
  let analysis = analyses.get(name);
  if (!analysis) {
    analysis = analyseSample(name);
    analyses.set(name, analysis);
  }
  return analysis;
}

async function analyseSample(name: SampleName): Promise<Analysis> {
  const file = path.join(process.cwd(), "public/fixtures", `${name}.pdf`);
  const result = await analyse(await readFile(file));
  if (!result.ok) throw new Error(`${name}: ${result.rejection}`);
  return result.analysis;
}

/** A Sample Analysis page. `children` introduces the resume. */
export async function Sample({
  name,
  title,
  children,
}: {
  name: SampleName;
  title: string;
  children: ReactNode;
}) {
  return (
    <main>
      <div className={styles.intro}>
        <h1>{title}</h1>
        {children}
      </div>
      <Results
        analysis={await analysisOf(name)}
        pdfUrl={`${BASE_PATH}/fixtures/${name}.pdf`}
      />
    </main>
  );
}
