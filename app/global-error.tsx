"use client";

import { ErrorMessage } from "./error-message";
import "./globals.css";

/** Shown when the layout failed too, so it has no header or footer. */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <ErrorMessage retry={retry} />
      </body>
    </html>
  );
}
