"use client";

import {
  browserSupportsWebAuthn,
  WebAuthnError,
} from "@simplewebauthn/browser";
import { useSyncExternalStore } from "react";

const never = () => () => {};

/** Whether this browser can use passkeys, or undefined until that is known. */
export function usePasskeySupport(): boolean | undefined {
  return useSyncExternalStore(
    never,
    () => browserSupportsWebAuthn(),
    () => undefined,
  );
}

export type BrowserProblem =
  | "cancelled"
  | "already-added"
  | "unsuitable-device"
  | "browser-failed";

/** Why the browser gave no passkey. It doesn't tell cancelling from a timeout. */
export function browserProblem(error: unknown): BrowserProblem {
  if (!(error instanceof WebAuthnError)) return "browser-failed";
  switch (error.code) {
    case "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED":
      return "already-added";
    case "ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT":
    case "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT":
      return "unsuitable-device";
  }
  return error.name === "NotAllowedError" || error.name === "AbortError"
    ? "cancelled"
    : "browser-failed";
}
