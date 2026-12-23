import { BASE_PATH } from "./base-path";
import styles from "./page.module.css";

/** Says nothing about the error itself, which is in the server's log. */
export function ErrorMessage({ retry }: { retry: () => void }) {
  return (
    <main className={styles.intro}>
      <title>Something went wrong | Resume Analyzer</title>
      <h1>Something went wrong</h1>
      <p role="alert">
        This is a problem on our side, not something you did. Try again, and if
        it keeps happening, come back later.
      </p>
      <p>
        <button type="button" className={styles.retry} onClick={retry}>
          Try again
        </button>
      </p>
      <p>
        {/* A full page load, in case what is loaded now is part of the problem. */}
        <a href={BASE_PATH}>Go to the home page</a>
      </p>
    </main>
  );
}
