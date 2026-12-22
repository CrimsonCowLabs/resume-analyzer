export type Settings = {
  /** Scheme, host and port at which this machine reaches the app. */
  appAddress: string;
  resendApiKey: string;
  emailFrom: string;
  alertTo: string;
  dataDir: string;
  hostname: string;
  port: number;
};

/** Reports every problem at once, and never includes a setting's value. */
export function readSettings(env: NodeJS.ProcessEnv): Settings {
  const problems: string[] = [];
  const required = (name: string) => {
    // Compose passes a setting that isn't set as an empty string.
    const value = env[name]?.trim() ?? "";
    if (!value) problems.push(`${name} is not set.`);
    return value;
  };
  const email = (name: string) => {
    const value = required(name);
    if (value && !/[^\s@<]@[^\s@>]/.test(value)) {
      problems.push(`${name} must have an email address.`);
    }
    return value;
  };

  const appAddress = required("APP_ADDRESS");
  const url = URL.parse(appAddress);
  if (
    appAddress &&
    (url?.origin !== appAddress || !/^https?:$/.test(url.protocol))
  ) {
    problems.push(
      "APP_ADDRESS must be a scheme, host and any port with no path, such as http://192.0.2.10:3000.",
    );
  }

  const settings: Settings = {
    appAddress,
    resendApiKey: required("RESEND_API_KEY"),
    emailFrom: email("EMAIL_FROM"),
    alertTo: email("ALERT_TO"),
    dataDir: required("DATA_DIR"),
    hostname: env.HOSTNAME?.trim() || "127.0.0.1",
    port: Number(env.PORT?.trim() || 3001),
  };
  if (problems.length > 0) {
    throw new Error(
      [
        "The notifier can't start until its settings are fixed:",
        ...problems,
      ].join("\n- "),
    );
  }
  return settings;
}
