"use server";

import { currentUser, requireOwnOrigin } from "../../accounts";
import { deleteResume } from "../../resumes";

/** Takes the id of the Resume that the User was asked about. */
export async function deleteResumeAction(form: FormData) {
  await requireOwnOrigin();
  const user = await currentUser();
  if (!user) return "signed-out";
  try {
    return await deleteResume(user.id, String(form.get("resume") ?? ""));
  } catch (error) {
    console.error("A Resume could not be deleted:", error);
    return "failed";
  }
}
