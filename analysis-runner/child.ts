// The separate process that index.ts starts. Node.js runs this file as it is,
// without a build, so it and everything it imports need full file names and may
// use only TypeScript that disappears when the types are removed.
//
// It reads a PDF from standard input and writes the result to RESULT_PIPE. Its
// standard output and error aren't used, because they could quote the PDF.
import { readFileSync, writeFileSync } from "node:fs";
// Must come before PDF.js, which the next import loads.
import "./stop-when-out-of-memory.ts";
import { analyse } from "../analysis/index.ts";

const RESULT_PIPE = 3;

const result = await analyse(readFileSync(0));
writeFileSync(RESULT_PIPE, JSON.stringify(result));
