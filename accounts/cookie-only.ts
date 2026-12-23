import { headers } from "next/headers";

/** The request's cookies without its other headers. For use inside this module only. */
export async function cookieOnly(): Promise<Headers> {
  return new Headers({ cookie: (await headers()).get("cookie") ?? "" });
}
