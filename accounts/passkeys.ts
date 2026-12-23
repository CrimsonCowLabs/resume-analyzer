import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { isAPIError } from "better-auth/api";
import { z } from "zod";
import { currentUser, requireOwnOrigin } from ".";
import { clientAddress } from "../server/client-address";
import { eraseDeletedRows } from "../server/database";
import { consumeLimits } from "../server/rate-limit";
import { settings } from "../server/settings";
import { auth, deleteExpiredRequests } from "./auth";
import { cookieOnly } from "./cookie-only";
import { inTurn } from "./in-turn";
import { MAX_PASSKEY_NAME } from "./passkey-name";

export type Passkey = { id: string; name: string; added: Date };

const passkeyName = z.string().trim().min(1).max(MAX_PASSKEY_NAME);

/** What a browser made with a passkey, as JSON. Better Auth checks the rest. */
const browserResponse = z
  .string()
  .max(20_000)
  .transform((text, context): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue({ code: "custom", message: "Not JSON" });
      return z.NEVER;
    }
  })
  .pipe(z.looseObject({ id: z.string(), response: z.looseObject({}) }));

/** The passkeys of the User who made this request, oldest first. */
export async function listPasskeys(): Promise<Passkey[]> {
  const passkeys = await auth().api.listPasskeys({
    headers: await cookieOnly(),
  });
  return passkeys
    .map(({ id, name, createdAt }) => ({
      id,
      name: name ?? "Passkey",
      added: new Date(createdAt),
    }))
    .sort((a, b) => a.added.getTime() - b.added.getTime());
}

/**
 * Starts signing in with a passkey. The answer is the same for everyone: which
 * account it will be is known only once a passkey has been used.
 */
export async function startPasskeySignIn(): Promise<
  PublicKeyCredentialRequestOptionsJSON | "rate-limited"
> {
  await requireOwnOrigin();
  if (!(await allowPasskeyTry("sign-in"))) return "rate-limited";
  await deleteExpiredRequests();
  // No cookies, because a session would limit this to its own User's passkeys.
  return auth().api.generatePasskeyAuthenticationOptions({
    headers: new Headers(),
  });
}

/** Signs in the User whose passkey answered. It never makes an account. */
export async function finishPasskeySignIn(
  input: string,
): Promise<"signed-in" | "unknown-passkey" | "failed"> {
  await requireOwnOrigin();
  const response = browserResponse.safeParse(input);
  if (!response.success) return "failed";
  const headers = await cookieOnly();
  try {
    await inTurn(() =>
      auth().api.verifyPasskeyAuthentication({
        body: { response: response.data as unknown as AuthenticationResponseJSON },
        headers,
      }),
    );
    return "signed-in";
  } catch (error) {
    if (!isAPIError(error)) throw error;
    return error.body?.code === "PASSKEY_NOT_FOUND"
      ? "unknown-passkey"
      : "failed";
  }
}

export type AddingProblem =
  | "signed-out"
  | "sign-in-too-old"
  | "invalid-name"
  | "rate-limited"
  | "failed";

/** Checks the name too, before the User's device makes a passkey for nothing. */
export async function startAddingPasskey(
  name: string,
): Promise<PublicKeyCredentialCreationOptionsJSON | AddingProblem> {
  await requireOwnOrigin();
  if (!(await currentUser())) return "signed-out";
  if (!passkeyName.safeParse(name).success) return "invalid-name";
  if (!(await allowPasskeyTry("add"))) return "rate-limited";
  await deleteExpiredRequests();
  const headers = await cookieOnly();
  try {
    return await inTurn(() =>
      auth().api.generatePasskeyRegistrationOptions({ headers }),
    );
  } catch (error) {
    return addingProblem(error);
  }
}

export async function finishAddingPasskey(
  name: string,
  input: string,
): Promise<"added" | AddingProblem> {
  await requireOwnOrigin();
  const parsedName = passkeyName.safeParse(name);
  if (!parsedName.success) return "invalid-name";
  const response = browserResponse.safeParse(input);
  if (!response.success) return "failed";
  const headers = await cookieOnly();
  try {
    await inTurn(() =>
      auth().api.verifyPasskeyRegistration({
        body: { name: parsedName.data, response: response.data },
        headers,
      }),
    );
    return "added";
  } catch (error) {
    return addingProblem(error);
  }
}

function addingProblem(error: unknown): AddingProblem {
  if (!isAPIError(error)) throw error;
  if (error.body?.code === "UNAUTHORIZED") return "signed-out";
  if (error.body?.code === "SESSION_NOT_FRESH") return "sign-in-too-old";
  return "failed";
}

/** Someone else's passkey is "not-found", just like one that doesn't exist. */
export async function renamePasskey(
  id: string,
  name: string,
): Promise<"renamed" | "signed-out" | "invalid-name" | "not-found"> {
  await requireOwnOrigin();
  if (!(await currentUser())) return "signed-out";
  const parsedName = passkeyName.safeParse(name);
  if (!parsedName.success) return "invalid-name";
  if (!(await isOwnPasskey(id))) return "not-found";
  await auth().api.updatePasskey({
    body: { id, name: parsedName.data },
    headers: await cookieOnly(),
  });
  return "renamed";
}

/**
 * Removes a passkey and signs its User out everywhere but here, because a lost
 * device can still be signed in. If it isn't theirs or has already gone, the
 * rest still happens and the answer is the same.
 */
export async function removePasskey(
  id: string,
): Promise<"removed" | "signed-out"> {
  await requireOwnOrigin();
  if (!(await currentUser())) return "signed-out";
  const headers = await cookieOnly();
  if (await isOwnPasskey(id)) {
    await auth().api.deletePasskey({ body: { id }, headers });
    await eraseDeletedRows();
  }
  await auth().api.revokeOtherSessions({ headers });
  return "removed";
}

async function isOwnPasskey(id: string): Promise<boolean> {
  return (await listPasskeys()).some((passkey) => passkey.id === id);
}

/** Every use of a passkey needs a challenge from us, so this limits them all. */
async function allowPasskeyTry(purpose: "sign-in" | "add"): Promise<boolean> {
  const { passkeyTriesPerClient, passkeyTriesWindowMinutes } = settings();
  return consumeLimits([
    {
      key: `passkey-${purpose}:${await clientAddress()}`,
      max: passkeyTriesPerClient,
      windowMinutes: passkeyTriesWindowMinutes,
    },
  ]);
}
