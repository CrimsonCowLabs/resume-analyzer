import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "../../accounts";
import { listPasskeys } from "../../accounts/passkeys";
import { Passkeys } from "./passkeys";
import styles from "./settings.module.css";

export const metadata: Metadata = { title: "Settings" };

const day = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeZone: "UTC",
});

export default async function SettingsPage() {
  if (!(await currentUser())) redirect("/sign-in");
  const passkeys = await listPasskeys();

  return (
    <main className={styles.main}>
      <h1>Settings</h1>
      <Passkeys
        passkeys={passkeys.map(({ id, name, added }) => ({
          id,
          name,
          added: day.format(added),
        }))}
      />
    </main>
  );
}
