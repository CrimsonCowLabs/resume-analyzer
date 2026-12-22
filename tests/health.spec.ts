import { BASE_PATH, expect, test } from "./support/test";

test(
  "the health endpoint says only that the app is up",
  { tag: "@image" },
  async ({ request }) => {
    const response = await request.get(`${BASE_PATH}/health`);

    expect(response.status()).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(response.headers()["cache-control"]).toBe("no-store");
  },
);
