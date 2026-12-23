export const answerHeaders = {
  "Content-Type": "application/json",
  // Also stops proxies from holding back the start of the response.
  "Cache-Control": "no-store, no-transform",
  "X-Content-Type-Options": "nosniff",
};

/**
 * A response that starts at once and ends with `answer` as JSON when that is
 * ready. It tells the browser that the work has started, and the proxy that the
 * app hasn't stopped responding. `answer` must not reject.
 */
export const slowAnswer = (answer: Promise<unknown>) =>
  new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (text: string) =>
          controller.enqueue(new TextEncoder().encode(text));
        // Nothing is sent before the first byte. JSON may start with a space.
        send(" ");
        const json = JSON.stringify(await answer);
        try {
          send(json);
          controller.close();
        } catch {
          // The User has left the page.
        }
      },
    }),
    { headers: answerHeaders },
  );
