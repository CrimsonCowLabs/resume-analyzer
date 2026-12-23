import { currentUser, requireOwnOrigin, signOut } from ".";
import { deleteWithResume, type Deletion } from "../resumes";
import { database } from "../server/database";
import { inTurn } from "./in-turn";

/**
 * Permanently deletes the account of the User who made this request. They must
 * have confirmed that account, by its id: another tab may have signed in to a
 * different one since.
 *
 * This doesn't need a recent sign-in, as adding a passkey does. Deleting is a
 * right that shouldn't wait for an email, and it gives nobody access to anything.
 *
 * It throws only if nothing was deleted.
 */
export async function deleteAccount(
  confirmedId: string,
): Promise<Deletion | "signed-out" | "other-account"> {
  await requireOwnOrigin();
  const user = await currentUser();
  if (!user) return "signed-out";
  if (user.id !== confirmedId) return "other-account";

  const result = await inTurn(() =>
    deleteWithResume(user.id, () => {
      // Unused magic links and unfinished passkeys, which belong to no User as
      // far as the database knows.
      database()
        .prepare(
          `DELETE FROM verification WHERE json_valid(value) AND (
             json_extract(value, '$.email') = ? OR
             json_extract(value, '$.userData.id') = ?
           )`,
        )
        .run(user.email, user.id);
      // Sessions, passkeys and the rest go with it, by their foreign keys.
      database().prepare("DELETE FROM user WHERE id = ?").run(user.id);
    }),
  );
  try {
    // The session has gone, so this only clears the cookie.
    await signOut();
  } catch (error) {
    console.error("A cookie could not be cleared:", error);
  }
  return result;
}
