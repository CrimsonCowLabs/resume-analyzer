import { useRef, useState } from "react";
import styles from "./results.module.css";

export function ExtractedText({ text }: { text: string }) {
  const [message, setMessage] = useState("");
  const shown = useRef<HTMLPreElement>(null);

  if (text.trim() === "") {
    return <p>A machine can&rsquo;t read any text in this PDF.</p>;
  }

  async function copy() {
    // Emptied first so that a repeated message is announced again.
    setMessage("");
    try {
      await navigator.clipboard.writeText(text);
      setMessage("Copied");
    } catch {
      // The browser refused, so leave the text ready to copy by hand.
      if (shown.current) getSelection()?.selectAllChildren(shown.current);
      setMessage("Couldn’t copy. The text is selected, so copy it yourself.");
    }
  }

  return (
    <div className={styles.extracted}>
      <p>
        The raw text a machine reads out of the PDF, in the order it reads it,
        mistakes included.
      </p>
      <div className={styles.copy}>
        <button type="button" className={styles.action} onClick={copy}>
          Copy text
        </button>
        <span role="status">{message}</span>
      </div>
      <pre ref={shown}>{text}</pre>
    </div>
  );
}
