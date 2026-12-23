import { once } from "../server/once";

type Upload = { stop: AbortController; ended: Promise<void> };

/** The uploads in progress, by User. Each User can have one. */
const uploads = () => once("uploads", () => new Map<string, Upload>());

export const isUploading = (userId: string) => uploads().has(userId);

/**
 * Notes that a User's upload has started. Check first that they have no other.
 * `signal` says when to give up, and `end` must always be called.
 */
export function startUpload(userId: string): {
  signal: AbortSignal;
  end: () => void;
} {
  const stop = new AbortController();
  let resolve = () => {};
  const ended = new Promise<void>((done) => (resolve = done));
  uploads().set(userId, { stop, ended });
  return {
    signal: stop.signal,
    end: () => {
      uploads().delete(userId);
      resolve();
    },
  };
}

/** Tells a User's upload to stop, if there is one. */
export const stopUpload = (userId: string) => uploads().get(userId)?.stop.abort();

/** If a User's upload has been told to stop, waits until it has. */
export async function uploadStopped(userId: string): Promise<void> {
  const upload = uploads().get(userId);
  if (upload?.stop.signal.aborted) await upload.ended;
}
