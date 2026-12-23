import { useSyncExternalStore } from "react";

const never = () => () => {};

/** Whether JavaScript is running yet, which a button that needs it waits for. */
export const useHydrated = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
