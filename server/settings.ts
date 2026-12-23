import { BlockList, isIP } from "node:net";
import { once } from "./once";

export type Settings = {
  /** Scheme, host and port that visitors use, without the base path. */
  publicOrigin: string;
  /** The domain passkeys belong to: the host of `publicOrigin`, or a parent. */
  passkeyDomain: string;
  authSecret: string;
  dataDir: string;
  signupsOpen: boolean;
  /** Where email goes: to people through Resend, or to files on this machine. */
  email:
    | { via: "resend"; apiKey: string; from: string }
    | { via: "files"; directory: string };
  /** Holds the fake inbox and the clock's offset. Never set in production. */
  testSupportDir: string | undefined;
  linksPerEmail: number;
  linksPerClient: number;
  linksWindowMinutes: number;
  passkeyTriesPerClient: number;
  passkeyTriesWindowMinutes: number;
  uploadsPerUser: number;
  uploadsWindowMinutes: number;
  /** The proxies whose word is taken for a client's address. */
  trustedProxies: BlockList;
  clientAddressHeader: string;
};

export class SettingsError extends Error {}

export const settings = () => once("settings", () => read(process.env));

/** Reports every problem at once, and never includes a setting's value. */
function read(env: NodeJS.ProcessEnv): Settings {
  const isDev = env.NODE_ENV === "development";
  const problems: string[] = [];

  // Compose passes a setting that isn't set as an empty string.
  const optional = (name: string) => env[name]?.trim() || undefined;
  const required = (name: string, inDevelopment?: string) => {
    const value = optional(name) ?? (isDev ? inDevelopment : undefined);
    if (value === undefined) problems.push(`${name} is not set.`);
    return value ?? "";
  };
  const wholeNumber = (name: string, fallback: number) => {
    const value = optional(name);
    if (value === undefined) return fallback;
    if (!/^[1-9]\d{0,5}$/.test(value)) {
      problems.push(`${name} must be a whole number from 1 to 999999.`);
    }
    return Number(value);
  };

  const origin = required("PUBLIC_ORIGIN", "http://localhost:3000");
  const url = URL.parse(origin);
  const isLocal = url?.hostname === "localhost";
  if (origin && url?.origin !== origin) {
    problems.push(
      "PUBLIC_ORIGIN must be a scheme and host with no path, such as https://example.com.",
    );
  } else if (origin && url?.protocol !== "https:" && !isLocal) {
    problems.push("PUBLIC_ORIGIN must use https unless its host is localhost.");
  }

  const host = url?.hostname ?? "";
  const passkeyDomain = optional("PASSKEY_DOMAIN")?.toLowerCase() ?? host;
  const isParent = passkeyDomain.includes(".") && host.endsWith(`.${passkeyDomain}`);
  if (passkeyDomain !== host && !isParent) {
    problems.push(
      "PASSKEY_DOMAIN must be the host in PUBLIC_ORIGIN or a parent domain of it, such as example.com for https://app.example.com.",
    );
  }

  const authSecret = required(
    "AUTH_SECRET",
    "development-only-secret-that-protects-nothing",
  );
  if (authSecret && authSecret.length < 32) {
    problems.push("AUTH_SECRET must have at least 32 characters.");
  }

  const signups = optional("SIGNUPS_OPEN") ?? "false";
  if (signups !== "true" && signups !== "false") {
    problems.push("SIGNUPS_OPEN must be true or false.");
  }

  const dataDir = required("DATA_DIR", "data");

  const testSupportDir =
    optional("TEST_SUPPORT_DIR") ?? (isDev ? "data/development" : undefined);
  if (testSupportDir && url && !isLocal) {
    problems.push(
      "TEST_SUPPORT_DIR is for tests and development, so PUBLIC_ORIGIN must be on localhost.",
    );
  }

  const email: Settings["email"] = testSupportDir
    ? { via: "files", directory: `${testSupportDir}/inbox` }
    : {
        via: "resend",
        apiKey: required("RESEND_API_KEY"),
        from: required("EMAIL_FROM"),
      };

  const trustedProxies = new BlockList();
  for (const entry of optional("TRUSTED_PROXIES")?.split(",") ?? []) {
    if (!addTo(trustedProxies, entry.trim())) {
      problems.push(
        "TRUSTED_PROXIES must be IP addresses or ranges separated by commas, such as 192.0.2.1 or 192.0.2.0/24.",
      );
      break;
    }
  }

  const clientAddressHeader =
    optional("CLIENT_ADDRESS_HEADER") ?? "CF-Connecting-IP";
  if (!/^[A-Za-z0-9-]+$/.test(clientAddressHeader)) {
    problems.push("CLIENT_ADDRESS_HEADER must be the name of a header.");
  }

  const result: Settings = {
    publicOrigin: origin,
    passkeyDomain,
    authSecret,
    dataDir,
    signupsOpen: signups === "true",
    email,
    testSupportDir,
    linksPerEmail: wholeNumber("LINKS_PER_EMAIL", 5),
    linksPerClient: wholeNumber("LINKS_PER_CLIENT", 20),
    linksWindowMinutes: wholeNumber("LINKS_WINDOW_MINUTES", 60),
    passkeyTriesPerClient: wholeNumber("PASSKEY_TRIES_PER_CLIENT", 60),
    passkeyTriesWindowMinutes: wholeNumber("PASSKEY_TRIES_WINDOW_MINUTES", 60),
    uploadsPerUser: wholeNumber("UPLOADS_PER_USER", 10),
    uploadsWindowMinutes: wholeNumber("UPLOADS_WINDOW_MINUTES", 60),
    trustedProxies,
    clientAddressHeader,
  };
  if (problems.length > 0) {
    throw new SettingsError(
      ["The app can't start until its settings are fixed:", ...problems].join(
        "\n- ",
      ),
    );
  }
  return result;
}

function addTo(list: BlockList, entry: string): boolean {
  const [address = "", prefix, ...rest] = entry.split("/");
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  const family = version === 4 ? "ipv4" : "ipv6";
  if (prefix === undefined) {
    list.addAddress(address, family);
    return true;
  }
  if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)) {
    return false;
  }
  list.addSubnet(address, Number(prefix), family);
  return true;
}
