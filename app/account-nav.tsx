import Link from "next/link";
import { currentUser } from "../accounts";
import { signOutAction } from "./sign-in/actions";

export async function AccountNav() {
  const user = await currentUser();
  if (!user) return <Link href="/sign-in">Sign in</Link>;

  return (
    <form action={signOutAction} className="account">
      <Link href="/resume">Your Resume</Link>
      <Link href="/settings">Settings</Link>
      <span>{user.email}</span>
      <button type="submit">Sign out</button>
    </form>
  );
}
