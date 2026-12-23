// Loaded into the app with NODE_OPTIONS to stand in for Resend's API, so that
// tests can run the app's production email code without sending anything. It
// adds each request to FAKE_RESEND_LOG and answers after FAKE_RESEND_DELAY
// milliseconds with FAKE_RESEND_STATUS. That status is only for emails to
// FAKE_RESEND_REFUSES, if it is set, and the others are accepted.
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const {
  FAKE_RESEND_LOG = "",
  FAKE_RESEND_DELAY = "0",
  FAKE_RESEND_STATUS = "200",
  FAKE_RESEND_REFUSES,
} = process.env;

globalThis.fetch = async (input, init) => {
  const { url, method, headers, body } = new Request(input, init);
  if (new URL(url).host !== "api.resend.com") {
    throw new Error(`The app tried to reach ${url}`);
  }
  const text = await new Response(body).text();
  const request = {
    url,
    method,
    authorization: headers.get("authorization"),
    idempotencyKey: headers.get("idempotency-key"),
    body: JSON.parse(text),
  };
  appendFileSync(FAKE_RESEND_LOG, `${JSON.stringify(request)}\n`);
  await sleep(Number(FAKE_RESEND_DELAY));
  const isAccepted = FAKE_RESEND_REFUSES && request.body.to !== FAKE_RESEND_REFUSES;
  const status = isAccepted ? 200 : Number(FAKE_RESEND_STATUS);
  // Repeats the email, as an unhelpful error from a real service might.
  return Response.json(
    status === 200 ? { id: "made-up" } : { name: "made_up_error", message: text },
    { status },
  );
};
