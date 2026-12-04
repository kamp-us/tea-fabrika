// The namespace the Node side hands the stub in the laws on real workerd (tickets 2088 and 3221): each call is the wire's call, posted to a caller object of
// the fixture Worker (`ledger-worker.test-support.ts`), which answers it over its own stub of the target object. So the laws run the stub unchanged, and
// every call crosses a real object call inside workerd. An append and a wait answer one JSON value; a read and a list answer the response's body, the very
// JSON lines the object wrote. An HTTP answer that is no wire answer rejects, as a call that did not get through.
import type { Calls } from "./LedgerObject.ts";

/** The names of the four calls. */
type Method = keyof Calls;

/** What the stub reaches of one object over HTTP. */
type Reached = { readonly [K in Method]: (call: Parameters<Calls[K]>[0]) => Promise<unknown> };

/**
 * A namespace whose objects are reached through the caller object `caller`, at `origin`, as objects of `target` (ledgers, factory, overlimit, junk or
 * thrower), each request sent by `send` (`fetch`, or a law's stand-in).
 */
export const httpNamespace = (origin: string, caller: string, target: string, send: typeof fetch = fetch) => ({
  getByName: (object: string): Reached => {
    const post = async (method: Method, call: unknown): Promise<Response> => {
      const response = await send(`${origin}/call/${caller}/${target}/${encodeURIComponent(object)}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(call),
      });

      if (response.status !== 200) {
        throw new Error(`the call answered ${response.status}: ${(await response.text()).slice(0, 400)}`);
      }

      return response;
    };

    const one = (method: "append" | "wait") => async (call: unknown) => (await post(method, call)).json();

    const lines = (method: "read" | "streams") => async (call: unknown) => (await post(method, call)).body;

    return { append: one("append"), wait: one("wait"), read: lines("read"), streams: lines("streams") };
  },
});
