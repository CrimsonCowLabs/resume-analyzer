import type { Page, Request } from "@playwright/test";

/** Waits for the next server action while `work` runs, and returns the last one. */
export async function lastPost(page: Page, work: () => Promise<void>) {
  const posts: Request[] = [];
  const record = (request: Request) => {
    if (request.method() === "POST") posts.push(request);
  };
  page.on("request", record);
  await work();
  page.off("request", record);
  return posts.at(-1)!;
}

/** Sends a request again, with some headers and part of its body changed. */
export async function repeat(
  page: Page,
  request: Request,
  {
    headers = {},
    replace = ["", ""],
  }: { headers?: Record<string, string>; replace?: [string, string] },
) {
  const original = Object.entries(await request.allHeaders()).filter(
    ([name]) => !name.startsWith(":") && name !== "content-length",
  );
  const body = request.postDataBuffer()!.toString("latin1");
  return page.request.post(request.url(), {
    headers: { ...Object.fromEntries(original), ...headers },
    data: Buffer.from(body.replace(...replace), "latin1"),
    maxRedirects: 0,
  });
}
