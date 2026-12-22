// Puts the PDF.js files that the browser loads at run time where Next.js serves
// them. They come from the installed package, so they always match its version.
import { cpSync, rmSync } from "node:fs";

const from = "node_modules/pdfjs-dist";
const to = "public/pdfjs";

rmSync(to, { recursive: true, force: true });
for (const [source, target] of [
  ["legacy/build/pdf.worker.min.mjs", "pdf.worker.min.mjs"],
  // Character maps, fonts and image decoders that some PDFs rely on.
  ["cmaps", "cmaps"],
  ["standard_fonts", "standard_fonts"],
  ["wasm", "wasm"],
  ["LICENSE", "LICENSE"],
]) {
  cpSync(`${from}/${source}`, `${to}/${target}`, { recursive: true });
}
