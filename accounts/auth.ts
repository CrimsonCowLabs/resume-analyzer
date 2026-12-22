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

function create() {
  const { publicOrigin, authSecret, signupsOpen } = settings();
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
      // Passes cookies on to Next.js. Better Auth needs it to come last.
      nextCookies(),
    ],
  });
}
