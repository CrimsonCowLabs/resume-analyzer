import { MAX_PAGES } from "../../analysis";
import { MAX_PDF_MB } from "./limits";

/** What can be uploaded. The upload form refers to it by its id. */
export const Limits = () => (
  <ul id="limits">
    <li>PDF files only</li>
    <li>Up to {MAX_PDF_MB} MB</li>
    <li>Up to {MAX_PAGES} pages</li>
    <li>No password protection</li>
  </ul>
);

export const NeedsJavaScript = () => (
  <noscript>
    <p>Turn on JavaScript in your browser to upload your Resume.</p>
  </noscript>
);
