"use client";

import { ErrorMessage } from "./error-message";

/** Shown in place of a page that failed. */
export default function PageError({ retry }: { retry: () => void }) {
  return <ErrorMessage retry={retry} />;
}
