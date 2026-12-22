import type { Metadata } from "next";
import Link from "next/link";
import { Sample } from "../sample";

export const metadata: Metadata = {
  title: "Sample Analysis, fixed",
  description: "The Sample Analysis of a made-up resume after fixing it.",
};

export default function FixedSamplePage() {
  return (
    <Sample name="sample-resume-fixed" title="Sample Analysis, fixed">
      <p>
        This is Jo Sample&rsquo;s made-up resume again, now with the email
        address written out.
      </p>
      <p>
        <Link href="/sample">See it before the fix</Link>
      </p>
      <p>
        <Link href="/">Back to the home page</Link>
      </p>
    </Sample>
  );
}
