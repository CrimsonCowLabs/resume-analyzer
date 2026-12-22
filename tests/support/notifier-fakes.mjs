// Loaded into the notifier with NODE_OPTIONS, so that its code has no test
// switches and its image can't be put into a test mode. It stops the clock at
// FAKE_NOW until the test moves it, and stands in for Resend's API.
import { mock } from "node:test";

mock.timers.enable({
  apis: ["setTimeout", "Date"],
  now: Number(process.env.FAKE_NOW),
});

let answer = process.env.FAKE_RESEND_ANSWER;
process.on("message", (message) => {
  if (message.answer) answer = message.answer;
  if (message.advance) mock.timers.tick(message.advance);
  process.send({ done: true });
});

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (new URL(request.url).host !== "api.resend.com") {
    return realFetch(input, init);
  }
  process.send({
    attempt: {
      accepted: answer !== "refuse",
      url: request.url,
      method: request.method,
      authorization: request.headers.get("authorization"),
      idempotencyKey: request.headers.get("idempotency-key"),
      body: await request.json(),
    },
  });
  if (answer === "accept, then hang") {
    return new Promise((_, reject) =>
      init.signal.addEventListener("abort", () => reject(init.signal.reason)),
    );
  }
  return answer === "refuse"
    ? Response.json(
        // Repeats the address, as an unhelpful error from a real service might.
        { name: "made_up_error", message: process.env.ALERT_TO },
        { status: 422 },
      )
    : Response.json({ id: "made-up" });
};
