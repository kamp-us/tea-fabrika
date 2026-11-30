// The `Calls` the Node side hands the stub in the laws on real workerd (ticket 2088): each call is the wire's call, posted to a caller object of the fixture
// Worker (`ledger-worker.test-support.ts`), which answers it over its own stub of the Ledger object. So the laws run the stub unchanged, and every call
// crosses a real object call inside workerd. A read's and a list's answers come back as JSON lines.
import { Effect, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import type { Calls } from "./LedgerObject.ts";

/** A line or an answer that is no JSON: the name Alchemy gives it, so the stub reads it as it reads Alchemy's own. */
class RpcDecodeError extends Schema.TaggedError<RpcDecodeError, { readonly brand: unique symbol }>()("RpcDecodeError", {
  cause: Schema.Defect(),
}) {}

/** An HTTP answer that is no wire answer: the call did not get through. */
class CallFailed extends Schema.TaggedError<CallFailed, { readonly brand: unique symbol }>()("CallFailed", {
  status: Schema.Int,
  text: Schema.String,
}) {}

const parsed = (text: string) =>
  Effect.try({ try: (): unknown => JSON.parse(text), catch: (cause) => new RpcDecodeError({ cause }) });

/** A namespace whose objects are reached through the caller object `caller`, at `origin`, as objects of `target` (ledgers, junk or thrower). */
export const httpNamespace = (origin: string, caller: string, target: string) =>
  Effect.map(HttpClient.HttpClient, (client) => ({
    getByName: (object: string): Calls => {
      const post = (method: keyof Calls, call: unknown) =>
        Effect.flatMap(
          client.execute(
            HttpClientRequest.post(`${origin}/call/${caller}/${target}/${encodeURIComponent(object)}/${method}`).pipe(
              HttpClientRequest.bodyJsonUnsafe(call),
            ),
          ),
          (response) =>
            response.status === 200
              ? Effect.succeed(response)
              : Effect.flatMap(response.text, (text) => Effect.fail(new CallFailed({ status: response.status, text }))),
        );

      const one = (method: "append" | "wait") => (call: unknown) =>
        Effect.flatMap(post(method, call), (response) => Effect.flatMap(response.text, parsed));

      const lines = (method: "read" | "streams") => (call: unknown) =>
        Stream.unwrap(
          Effect.map(post(method, call), (response) =>
            response.stream.pipe(
              Stream.decodeText,
              Stream.splitLines,
              Stream.filter((line) => line.length > 0),
              Stream.mapEffect(parsed),
            ),
          ),
        );

      return { append: one("append"), wait: one("wait"), read: lines("read"), streams: lines("streams") };
    },
  }));
