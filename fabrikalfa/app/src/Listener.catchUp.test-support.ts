// What the laws of a dropped delivery share: a scripted GitHub that keeps the App's list of deliveries, says how each one ended, and sends one
// again when it is asked to, as signed bytes to the project's real receiver. It leaves out what only GitHub can show: its real order, how long
// a new attempt takes to be listed, the code of a refused connection and its limits.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, Effect, Layer } from "effect";

import type { Telling } from "./Listener.deliveries.test-support.ts";

const LIST = "GET /app/hook/deliveries";
const ATTEMPT = "POST /app/hook/deliveries/{delivery_id}/attempts";
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

interface Attempt {
  readonly id: number;
  readonly guid: string;
  readonly at: number;
  readonly redelivery: boolean;
  readonly event: string;
  readonly code: number;
}

/** Sends one signed delivery to the receiver, and gives the status GitHub is told. */
type Deliver = (id: string, telling: Telling) => Effect.Effect<number>;

/** How many deliveries GitHub gives on one page here: few, so a pass over the whole window is seen to read more. */
const PAGE = 2;

export const scriptedGitHub = Effect.gen(function* () {
  const scope = yield* Effect.scope;
  const rows: Attempt[] = [];
  /** The id the last attempt took. */
  let last = 0;
  const tellings = new Map<string, Telling>();
  /** Each request for the list, by the pass it began: a request with no cursor begins one. */
  const passes: number[] = [];
  /** Each delivery GitHub agreed to send again, by its guid. */
  const asked: string[] = [];
  const world: {
    /** The receiver of the life that runs now. With none, nobody answers and GitHub lists a zero. */
    receiver?: Deliver;
    /** Stands before each request to send one again. */
    before: Effect.Effect<void>;
    /** Stands before each request for the list. */
    listing: Effect.Effect<void>;
  } = { before: Effect.void, listing: Effect.void };

  const attempt = Effect.fnUntraced(function* (guid: string, redelivery: boolean, reach: boolean) {
    const telling = tellings.get(guid)!;
    // (taken before the wait, so two attempts on their way at once have two ids; they are listed as they end)
    const id = (last += 1);
    const code = reach && world.receiver ? yield* world.receiver(guid, telling) : 0;
    rows.push({ id, guid, at: Date.now(), redelivery, event: telling.event, code });
    return code;
  });

  const list = (request: GitHub.Request): GitHub.Reply => {
    const cursor = request.query["cursor"];
    if (cursor === undefined) passes.push(0);
    passes[passes.length - 1]! += 1;
    const seen = rows.toSorted((a, b) => b.at - a.at || b.id - a.id);
    const from = cursor === undefined ? 0 : seen.findIndex(({ id }) => String(id) === cursor) + 1;
    const part = seen.slice(from, from + PAGE);
    const link = `<https://api.github.com/app/hook/deliveries?per_page=100&cursor=${part.at(-1)?.id}>; rel="next"`;
    return {
      status: 200,
      headers: { ...JSON_HEADERS, ...(from + PAGE < seen.length ? { link } : {}) },
      body: JSON.stringify(
        part.map(({ at, code, ...row }) => ({
          ...row,
          delivered_at: new Date(at).toISOString(),
          duration: 0.1,
          status: code === 0 ? "failed to connect" : "sent",
          status_code: code,
          action: null,
          installation_id: null,
          repository_id: null,
        })),
      ),
    };
  };
  const fake = yield* Layer.build(
    GitHubTest.layer([
      { route: LIST, reply: list },
      { route: ATTEMPT, reply: () => ({ status: 202, headers: JSON_HEADERS, body: "{}" }) },
    ]),
  ).pipe(Effect.map((context) => Context.get(context, GitHub.GitHub)));
  /** The requests with no reply yet, and when the last one had its own. */
  const requests = { open: 0, ended: 0 };
  const noted = <A, E, R>(sent: Effect.Effect<A, E, R>) =>
    Effect.suspend(() => {
      requests.open += 1;
      return Effect.ensuring(
        sent,
        Effect.sync(() => {
          requests.open -= 1;
          requests.ended = Date.now();
        }),
      );
    });
  const service = GitHub.GitHub.of({
    ...fake,
    send: (request) =>
      noted(
        request.route !== ATTEMPT
          ? Effect.andThen(request.route === LIST ? world.listing : Effect.void, fake.send(request))
          : Effect.gen(function* () {
              yield* world.before;
              const row = rows.find(({ id }) => String(id) === request.params["delivery_id"])!;
              asked.push(row.guid);
              // (GitHub says yes first, and sends it on its own: a host that stops then has asked all the same)
              yield* Effect.forkIn(attempt(row.guid, true, true), scope);
              return yield* fake.send(request);
            }),
      ),
  });
  return {
    service,
    rows,
    passes,
    asked,
    world,
    /**
     * Whether every pass asked for so far is over. A pass that waits for its turn sends its first request some 20 milliseconds after the one before
     * it, so after a second without a request none waits.
     */
    isQuiet: () => requests.open === 0 && Date.now() - requests.ended > 1000,
    /** Something happened: GitHub sends its delivery once, to the receiver, and lists how it ended. */
    happens: (guid: string, telling: Telling) =>
      Effect.suspend(() => {
        tellings.set(guid, telling);
        return attempt(guid, false, true);
      }),
    /** Makes everything listed so far a day older. */
    age: Effect.sync(() => {
      for (const [n, row] of rows.entries()) rows[n] = { ...row, at: row.at - 24 * 3600 * 1000 };
    }),
    /** The same, with the delivery lost on its way. */
    drops: (guid: string, telling: Telling) =>
      Effect.suspend(() => {
        tellings.set(guid, telling);
        return attempt(guid, false, false);
      }),
  };
});
