import type { Field, KnownField } from "./types.ts";

export const missing: Field = { status: "missing" };

export const found = (value: string): KnownField => ({ status: "found", value });

/** `reason` is a sentence. */
export const uncertain = (value: string, reason: string): KnownField => ({
  status: "uncertain",
  value,
  reason,
});

/** Found, unless there is a reason to doubt it. */
export const known = (value: string, problem?: string): KnownField =>
  problem ? uncertain(value, problem) : found(value);
