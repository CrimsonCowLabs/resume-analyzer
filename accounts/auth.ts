import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import { nextCookies } from "better-auth/next-js";
import { magicLink } from "better-auth/plugins";
import { BASE_PATH } from "../app/base-path";
import { database } from "../server/database";
import { sendEmail } from "../server/email";
import { once } from "../server/once";
import { settings } from "../server/settings";
import { LINK_MINUTES } from "./link-minutes";

const SESSION_DAYS = 30;

/** How recently someone must have signed in to add a passkey. */
const RECENT_SIGN_IN_HOURS = 24;

/**
 * Better Auth, for use inside this module only. None of its own HTTP endpoints
 * are served: they would bypass the button that confirms a sign-in and our rate
 * limits. Serve only the ones that a feature needs.
 */
export const auth = () => once("auth", create);

export async function migrateAccountTables() {
  const { runMigrations } = await getMigrations(auth().options);
  await runMigrations();
}

/**
 * Deletes expired magic links and passkey challenges, which can hold an email
 * address. Better Auth does this only for magic links, and not every time.
 * Returns how many there were.
 */
export const deleteExpiredRequests = () => deleteExpired("verification");

/**
 * Deletes sessions that have expired, which would add up to a history of sign-ins.
 * Better Auth does this only for a browser that comes back. Returns how many there
 * were.
 */
export const deleteExpiredSessions = () => deleteExpired("session");

async function deleteExpired(model: "verification" | "session"): Promise<number> {
  const { adapter } = await auth().$context;
  return adapter.deleteMany({
    model,
    where: [{ field: "expiresAt", operator: "lt", value: new Date() }],
  });
}

function create() {
  const { publicOrigin, passkeyDomain, authSecret, signupsOpen } = settings();
  return betterAuth({
    baseURL: publicOrigin,
    basePath: `${BASE_PATH}/api/auth`,
    secret: authSecret,
    database: database(),
    telemetry: { enabled: false },
    user: {
      additionalFields: {
        lastSignInAt: { type: "date", required: false, input: false },
      },
    },
    session: {
      expiresIn: SESSION_DAYS * 24 * 60 * 60,
      disableSessionRefresh: true,
      // A passkey outlasts the session that added it, so someone who finds a
      // device signed in can't use it to give themselves lasting access.
      freshAge: RECENT_SIGN_IN_HOURS * 60 * 60,
    },
    advanced: {
      cookiePrefix: "resume-analyzer",
      defaultCookieAttributes: { path: BASE_PATH },
      // We have no use for it, so we don't keep it.
      ipAddress: { disableIpTracking: true },
    },
    databaseHooks: {
      session: {
        create: {
          // Every way of signing in makes a session, so this covers them all.
          after: async ({ userId, createdAt }, context) => {
            await context?.context.internalAdapter.updateUser(userId, {
              lastSignInAt: createdAt,
            });
          },
        },
      },
    },
    plugins: [
      magicLink({
        expiresIn: LINK_MINUTES * 60,
        storeToken: "hashed",
        disableSignUp: !signupsOpen,
        sendMagicLink: ({ email, token }) =>
          sendEmail({
            to: email,
            subject: "Your Resume Analyzer sign-in link",
            // Browsers keep what follows the # to themselves, so the token
            // stays out of proxy logs and the Referer header.
            text: [
              "Open this link to sign in to Resume Analyzer:",
              `${publicOrigin}${BASE_PATH}/sign-in/link#${token}`,
              `It works once and expires in ${LINK_MINUTES} minutes.`,
              "If you didn't ask for it, you can ignore this email.",
            ].join("\n\n"),
          }),
      }),
      passkey({
        rpID: passkeyDomain,
        rpName: "Resume Analyzer",
        origin: publicOrigin,
        authenticatorSelection: {
          // The passkey itself says whose it is, so nobody types an address.
          residentKey: "required",
          // A passkey is all it takes to sign in, so having the device isn't
          // enough: it must also check a fingerprint, face or PIN.
          userVerification: "required",
        },
        advanced: { webAuthnChallengeCookie: "passkey_challenge" },
      }),
      // Passes cookies on to Next.js. Better Auth needs it to come last.
      nextCookies(),
    ],
  });
}
