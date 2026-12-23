import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser, signupsOpen } from "../../accounts";
import { listPasskeys } from "../../accounts/passkeys";
import { DeleteAccount } from "./delete-account";
import { Passkeys } from "./passkeys";
import styles from "./settings.module.css";

export const metadata: Metadata = { title: "Settings" };

const day = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "long",
  timeZone: "UTC",
});

export default async function SettingsPage() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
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
      <DeleteAccount
        id={user.id}
        email={user.email}
        signupsOpen={signupsOpen()}
      />
    </main>
  );
}
