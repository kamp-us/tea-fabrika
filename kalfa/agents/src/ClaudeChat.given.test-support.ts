/**
 * Test code only: the ordinary laws of the chat image (`ClaudeChat.integration.test.ts`) run on an image that they build. They
 * import this file first, so with a given image they stop here, before anything that has the container tool is loaded.
 */
if (process.env["KALFA_CHAT_IMAGE"] !== undefined)
  throw new Error(
    "KALFA_CHAT_IMAGE is set, and these laws take no given image. Only `attempt` in ClaudeReviewed.test-support.ts does, with a list that was allowed, and it is off",
  );
export {};
