import { useEffect, useRef, useState } from "react";
import type { Location, PageSize } from "../../analysis";
import { BASE_PATH } from "../base-path";
import styles from "./results.module.css";

const PDFJS_FILES = `${BASE_PATH}/pdfjs`;

// Enough pixels to stay sharp when zoomed in, without using too much memory.
const MAX_CANVAS_WIDTH = 1400;
const MAX_CANVAS_HEIGHT = 2000;

/**
 * Shows every page of a PDF, with an optional place highlighted. Pages are only
 * pictures: the Extracted Text holds what they say.
 */
export function PdfViewer({
  url,
  pages,
  highlight,
  onReturn,
}: {
  url: string;
  pages: PageSize[];
  highlight?: Location & { label: string };
  /** Called to go back to whatever asked for the highlight. */
  onReturn: () => void;
}) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const mark = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stopped = false;
    let stopLoading: (() => void) | undefined;

    async function draw() {
      // The legacy build also works in browsers that are a few years old.
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      if (stopped) return;
      pdfjs.GlobalWorkerOptions.workerSrc = `${PDFJS_FILES}/pdf.worker.min.mjs`;
      const loading = pdfjs.getDocument({
        url,
        cMapUrl: `${PDFJS_FILES}/cmaps/`,
        standardFontDataUrl: `${PDFJS_FILES}/standard_fonts/`,
        wasmUrl: `${PDFJS_FILES}/wasm/`,
        verbosity: pdfjs.VerbosityLevel.ERRORS,
      });
      stopLoading = () => void loading.destroy();

      const pdf = await loading.promise;
      for (const [index, canvas] of canvases.current.entries()) {
        if (stopped || !canvas) return;
        const page = await pdf.getPage(index + 1);
        const { width, height } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(MAX_CANVAS_WIDTH / width, MAX_CANVAS_HEIGHT / height),
        });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        await page.render({ canvas, viewport }).promise;
      }
    }

    draw().then(
      () => {
        if (!stopped) setState("ready");
      },
      () => {
        if (!stopped) setState("failed");
      },
    );
    return () => {
      stopped = true;
      stopLoading?.();
    };
  }, [url]);

  const page = highlight?.page;
  const { x, y, width, height } = highlight?.region ?? wholePage;
  useEffect(() => {
    if (page) mark.current?.scrollIntoView({ block: "center" });
  }, [page, x, y]);

  return (
    <section aria-labelledby="original-pdf" className={styles.viewer}>
      <div className={styles.viewerHeader}>
        <h2 id="original-pdf">Original PDF</h2>
        <p role="status">
          {state === "loading" && "Loading the PDF"}
          {state === "ready" &&
            highlight &&
            `Highlighted on page ${highlight.page}: ${highlight.label}`}
        </p>
        {highlight && (
          <button
            type="button"
            className={`${styles.action} ${styles.return}`}
            onClick={onReturn}
          >
            Back to the Finding
          </button>
        )}
      </div>
      {state === "failed" && (
        <p role="alert">
          The PDF can&rsquo;t be shown here. <a href={url}>Open it on its own</a>
        </p>
      )}
      <div
        role="group"
        aria-label="PDF pages"
        tabIndex={0}
        className={styles.pages}
        hidden={state === "failed"}
      >
        {pages.map((size, index) => (
          <div key={index} className={styles.page}>
            <canvas
              ref={(canvas) => {
                canvases.current[index] = canvas;
              }}
              role="img"
              aria-label={`Page ${index + 1} of ${pages.length}`}
              width={size.width}
              height={size.height}
            />
            {page === index + 1 && (
              // The content security policy blocks styles in the page's markup.
              // This one is allowed because a script sets it, after a click.
              <div
                ref={mark}
                className={styles.highlight}
                style={{
                  left: percent(x),
                  top: percent(y),
                  width: percent(width),
                  height: percent(height),
                }}
                data-testid="highlight"
              />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

const wholePage = { x: 0, y: 0, width: 1, height: 1 };

const percent = (fraction: number) => `${fraction * 100}%`;
