import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { BlobId, Path } from "@kalfa/git/Tree";
import { type Entry, Ledger, Position, Revision, type Transaction } from "@kalfa/ledger";
import { Effect, Option, Result, Stream } from "effect";

import { connectCriteria } from "./Criteria.test-support.ts";
import { planSource } from "./PlanRows.ts";
import { PlanSource } from "./Plans.ts";
import { entriesOf } from "./TicketHistory.ts";
import { help, type memory, project, request, world, wrap } from "./Tracker.test-support.ts";

type Store = Effect.Success<typeof memory>;
type Brief = typeof brief.Type;
type World = Effect.Success<ReturnType<typeof world>>;

export const STREAM = "plans/" + project;
export const reads = {
  repository: "repo",
  commit: "start",
  instructions: "start",
  records: "start",
  planning: "prompt",
  settings: "settings",
  harness: "harness",
  model: "model",
  effort: "effort",
  answers: [{ question: "destination", answer: "support" }],
};
type Turned = Parameters<Store["host"]["savePlan"]>[1];
/** What a host knows of a planner's turn, before the plan has a row. */
export const turned = (text = "", asked = request("prepare")): Turned => ({
  ticket: 1,
  revision: 1,
  inputs: "inputs" + text,
  request: asked,
  turn: "turn" + text,
  result: "result" + text,
  reads,
  files: {
    _tag: "known",
    files: [
      { path: Path.make("src/help.ts"), held: { _tag: "file", id: BlobId.make("a".repeat(40)) } },
      { path: Path.make("src/new.ts"), held: { _tag: "nothing" } },
      { path: Path.make("docs"), held: { _tag: "other", holds: "folder" } },
    ],
  },
});
/** `count` sections, of which no two fit in one part. */
export const sections = (count: number, text = "") =>
  Array.from(
    { length: count },
    (_, i) => "## Step " + (i + 1) + "\n\n" + text + "x".repeat(60) + "\n",
  );
const limit = 120;

/** One ticket and the calls that the planner's host makes for it, over any Ledger of the same store. */
export const planning = (env: World, store: Store, origin?: World["origin"]) => {
  const api = connectCriteria(env, store, origin);
  const save = (text: string, { step = request("prepare"), value = turned() } = {}) =>
    store.host.savePlan(api.binding(step), value, text, limit).pipe(Effect.provide(api.live));
  const saved = Stream.runCollect(store.ledger.read(STREAM, Revision.make(0)));
  /** The real check, on the rows alone. `today` is what the project reads now. */
  const check = Effect.fnUntraced(function* ({
    today = (() => Result.succeed(reads)) as Parameters<typeof planSource>[1],
    offered = undefined as Brief | undefined,
  } = {}) {
    const brief = offered ?? (yield* api.brief(1));
    const send = request("check");
    const service = yield* store.host
      .bindPlan({ ...api.binding(send), _tag: "check_plan", brief })
      .pipe(
        Effect.provideService(PlanSource, planSource(env.origin.computer, today)),
        Effect.provide(api.live),
      );
    return yield* service.call({ ...api.delivery(send, "check_plan"), brief });
  });
  return { ...api, save, saved, check };
};

export const setup = Effect.fnUntraced(function* (store: Store) {
  const env = yield* world();
  const calls = planning(env, store);
  yield* calls.fileTicket(request("file"), help);
  return { env, store, ...calls };
});

/** The store as its reader would see it with other rows in the plans' stream. No writer can make these. */
export const withRows = (
  store: Store,
  alter: (rows: readonly Entry[]) => readonly Entry[],
): Store => ({
  ...store,
  ledger: wrap(store.ledger, (tx): Transaction => {
    const real = Result.getOrThrow(entriesOf(tx, STREAM));
    const rows = alter(real).map((row, i) => ({
      ...row,
      revision: Revision.make(i + 1),
      position: Position.make(1_000 + i),
    }));
    return {
      ...tx,
      read: (stream, after, options) =>
        stream === STREAM
          ? { entries: rows.slice(after), next: Option.none() }
          : tx.read(stream, after, options),
      get: (stream, id) =>
        stream === STREAM
          ? Option.fromNullishOr(rows.find((row) => row.id === id))
          : tx.get(stream, id),
      head: (stream) =>
        stream === STREAM
          ? {
              revision: Revision.make(rows.length),
              position: rows.at(-1)?.position ?? Position.make(0),
            }
          : tx.head(stream),
    };
  }),
});

/** How a write can stop: before it, inside it with nothing kept, or after it with its answer lost. */
export const stops = ["before", "inside", "reply"] as const;
/** The store whose Ledger stops once, at its `at`th transaction. `hit` says whether it got there. */
export function stopping(store: Store, at: number, how: (typeof stops)[number]) {
  let count = 0;
  const state = { hit: false };
  const { ledger } = store;
  const cut = Ledger.of({
    ...ledger,
    transaction: (step) =>
      Effect.suspend(() => {
        if (++count !== at) return ledger.transaction(step);
        state.hit = true;
        if (how === "before") return Effect.die("stopped before the write");
        if (how === "reply")
          return ledger.transaction(step).pipe(Effect.andThen(Effect.die("lost reply")));
        return ledger.transaction((tx) => {
          step(tx);
          throw new Error("stopped before the commit");
        });
      }),
  });
  return { state, store: { ...store, ledger: cut } };
}

/** A plan saved on real storage that is closed and opened again after every stop. */
export const planStory = Effect.fnUntraced(function* <E>(
  open: Effect.Effect<Store, E, import("effect").Scope.Scope>,
) {
  const env = yield* world();
  const text = sections(3).join("");
  const kept: (readonly Entry[])[] = [];
  yield* Effect.scoped(
    Effect.gen(function* () {
      yield* planning(env, yield* open).fileTicket(request("file"), help);
    }),
  );
  for (let at = 1; at <= 6; at++)
    yield* Effect.scoped(
      Effect.gen(function* () {
        const calls = planning(env, stopping(yield* open, at, "reply").store);
        yield* Effect.exit(calls.save(text));
        kept.push(yield* calls.saved);
      }),
    );
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const calls = planning(env, yield* open);
      const answer = yield* calls.save(text);
      return { text, kept, answer, checked: yield* calls.check(), rows: yield* calls.saved };
    }),
  );
});
