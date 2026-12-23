import { BASE_PATH, expect, test } from "./support/test";

const pages = [
  BASE_PATH,
  `${BASE_PATH}/sample`,
  `${BASE_PATH}/privacy`,
  `${BASE_PATH}/sign-in`,
  `${BASE_PATH}/sign-in/link`,
  `${BASE_PATH}/no-such-page`,
];

function parsePolicy(header: string | undefined) {
  return new Map(
    (header ?? "")
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .map(([name = "", ...sources]) => [name, sources]),
  );
}

test.describe("content security policy", { tag: "@image" }, () => {
  for (const path of pages) {
    test(`allows only the app's own content on ${path}`, async ({
      request,
    }) => {
      const response = await request.get(path);
      const policy = parsePolicy(response.headers()["content-security-policy"]);

      expect(policy.get("default-src")).toEqual(["'none'"]);
      expect(policy.get("base-uri")).toEqual(["'none'"]);
      expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
      const sources = [...policy.values()].flat();
      expect(sources).not.toContain("'unsafe-inline'");
      expect(sources).not.toContain("'unsafe-eval'");
      // Every source is a quoted keyword or nonce: no other host is trusted.
      expect(sources.filter((source) => !/^'.+'$/.test(source))).toEqual([]);
    });
  }

  test("uses a new nonce for every response", async ({ request }) => {
    const nonce = async () => {
      const headers = (await request.get(BASE_PATH)).headers();
      return /'nonce-([^']+)'/.exec(headers["content-security-policy"] ?? "")?.[1];
    };

    const first = await nonce();
    expect(first).toBeTruthy();
    expect(await nonce()).not.toBe(first);
  });

  for (const path of pages) {
    test(`doesn't block the app's own content on ${path}`, async ({ page }) => {
      await page.addInitScript(() => {
        document.addEventListener("securitypolicyviolation", (event) =>
          console.error(`violation: ${event.violatedDirective}`),
        );
      });
      const violations: string[] = [];
      page.on("console", (message) => {
        if (/violation|Content Security Policy/.test(message.text())) {
          violations.push(message.text());
        }
      });
      await page.goto(path, { waitUntil: "networkidle" });

      expect(violations).toEqual([]);
    });
  }

  // Both write markup into the page, as text from a hostile Resume would. A
  // script made with createElement wouldn't do: 'strict-dynamic' allows those.
  test("stops an injected script tag", async ({ page }) => {
    await page.goto(BASE_PATH);
    const title = await page.evaluate(() => {
      document.write(
        "<title>safe</title><script>document.title = 'injected'</script>",
      );
      document.close();
      return document.title;
    });

    expect(title).toBe("safe");
  });

  test("stops an injected event handler", async ({ page }) => {
    await page.goto(BASE_PATH);
    const title = await page.evaluate(() => {
      document.title = "safe";
      document.body.insertAdjacentHTML(
        "beforeend",
        `<button id="injected" onclick="document.title = 'injected'"></button>`,
      );
      document.getElementById("injected")?.click();
      return document.title;
    });

    expect(title).toBe("safe");
  });
});

test("sets no cookies", { tag: "@image" }, async ({ page, context }) => {
  await page.goto(BASE_PATH, { waitUntil: "networkidle" });

  expect(await context.cookies()).toEqual([]);
});
