import type { Metadata } from "next";
import Link from "next/link";
import { Sample } from "./sample";

export const metadata: Metadata = {
  title: "Sample Analysis",
  description:
    "A made-up resume PDF beside the text a machine reads from it and the problems it has.",
};

export default function SamplePage() {
  return (
    <Sample name="sample-resume" title="Sample Analysis">
      <p>
        Jo Sample and this resume are made up, but the results are real: they
        come from the same checks your resume would get. They model a Generic
        ATS, not a named vendor.
      </p>
      <p>
        <Link href="/sample/fixed">See this resume with its problem fixed</Link>
      </p>
      <p>
        <Link href="/">Back to the home page</Link>
      </p>
    </Sample>
  );
}
