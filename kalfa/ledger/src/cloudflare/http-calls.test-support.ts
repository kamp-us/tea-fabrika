// The namespace the Node side hands the stub in the laws on real workerd (tickets 2088 and 3221): each call is the wire's call, posted to a caller object of
// the fixture Worker (`ledger-worker.test-support.ts`), which answers it over its own stub of the target object. So the laws run the stub unchanged, and
// every call crosses a real object call inside workerd. An append and a wait answer one JSON value; a read and a list answer the response's body, the very
// JSON lines the object wrote. An HTTP answer that is no wire answer rejects, as a call that did not get through.
//
// Each call crosses on an HTTP request of its own, so two answers may reach Node in either order, while a stub inside workerd gets them in the order its
// object gave them. A law on that order (W4: an append answers before any wait it woke) needs it kept: each namespace names a line of its own on every
// request, the caller object numbers its answers on each line as it gives them, and this file hands a line's answers on to the stub in that order. A call
// on no line (a law's own post) is given no place, so it leaves no gap in any line's count.
import { randomUUID } from "node:crypto";

import type { Calls } from "./LedgerObject.ts";

/** The names of the four calls. */
type Method = keyof Calls;

/** What the stub reaches of one object over HTTP. */
type Reached = { readonly [K in Method]: (call: Parameters<Calls[K]>[0]) => Promise<unknown> };

/** The header that carries a caller object's answer's place on its line: 1 for the first answer it gave there, then 2, and so on. */
const AT = "x-answered-at";

/** The header that names a namespace's line, which the caller object counts its answers on. */
const LINE = "x-line";

/** One line's answers as this file hands them on: the place of the last one handed on, and the later ones waiting their turn. */
interface Turns {
  handed: number;
  readonly waiting: Map<number, () => void>;
}

/** The turns of each line. */
const turnsOf = new Map<string, Turns>();

/**
 * Waits until every answer given on `line` before the one at `at` has been handed on, then counts this one handed and lets the next go. An answer with no
 * place (a call the Worker refused before it reached the caller) waits for nothing. A place of 1 starts a new count: the object was made again.
 */
const inTurn = async (line: string, at: number | undefined): Promise<void> => {
  if (at === undefined) {
    return;
  }

  const turns = turnsOf.get(line) ?? { handed: 0, waiting: new Map() };

  turnsOf.set(line, turns);

  if (at === 1) {
    turns.handed = 0;
  }

  if (at > turns.handed + 1) {
    await new Promise<void>((go) => {
      turns.waiting.set(at, go);
    });
  }

  turns.handed = at;

  const next = turns.waiting.get(at + 1);

  turns.waiting.delete(at + 1);
  next?.();
};

/** A response's place, when it has one. */
const placeOf = (response: Response): number | undefined => {
  const at = Number(response.headers.get(AT));

  return Number.isInteger(at) && at > 0 ? at : undefined;
};

/**
 * A namespace whose objects are reached through the caller object `caller`, at `origin`, as objects of `target` (ledgers, factory, overlimit, junk or
 * thrower), each request sent by `send` (`fetch`, or a law's stand-in).
 */
export const httpNamespace = (
  origin: string,
  caller: string,
  target: string,
  send: typeof fetch = fetch,
) => {
  const line = randomUUID();

  return {
    getByName: (object: string): Reached => httpObject(origin, caller, target, object, line, send),
  };
};

/** One object reached through the caller object, on `line`. */
const httpObject = (
  origin: string,
  caller: string,
  target: string,
  object: string,
  line: string,
  send: typeof fetch,
): Reached => {
  const post = (method: Method, call: unknown): Promise<Response> =>
    send(`${origin}/call/${caller}/${target}/${encodeURIComponent(object)}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", [LINE]: line },
      body: JSON.stringify(call),
    });

  /** What `read` makes of a response, handed on in its turn: what it needs of the body is read first, so the turn takes no more waiting. */
  const handed = async <A>(
    response: Response,
    read: (response: Response) => Promise<A>,
  ): Promise<A> => {
    const refused = response.status === 200 ? undefined : await response.text();
    const value =
      refused === undefined
        ? await read(response).then(
            (gave) => ({ gave }),
            (error: unknown) => ({ error }),
          )
        : undefined;

    await inTurn(line, placeOf(response));

    if (value === undefined) {
      throw new Error(`the call answered ${response.status}: ${(refused ?? "").slice(0, 400)}`);
    }

    if ("error" in value) {
      throw new Error("the call's answer could not be read", { cause: value.error });
    }

    return value.gave;
  };

  const one = (method: "append" | "wait") => async (call: unknown) =>
    handed(await post(method, call), async (response): Promise<unknown> =>
      JSON.parse(await response.text()),
    );

  const lines = (method: "read" | "streams") => async (call: unknown) =>
    handed(await post(method, call), async (response) => response.body);

  return {
    append: one("append"),
    wait: one("wait"),
    read: lines("read"),
    streams: lines("streams"),
  };
};
