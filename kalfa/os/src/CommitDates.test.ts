import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { InboxLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Exit, Result, Schema } from "effect";

import { Publications } from "./index.ts";
import { draws, outcomes, world, write } from "./Publications.test-support.ts";

/** This world runs no program, so its inboxes take no mail. The requests are kept beside them, and are read as the inbox here. */
const asksOf = (stream: string) => stream.replace(/^inbox\//u, "asks/");
const withMail = (tx: Transaction): Pick<Transaction, "read" | "head"> => ({
  head: (stream) => tx.head(asksOf(stream)),
  read: (stream, after, options) => {
    const page = tx.read(asksOf(stream), after, options);
    return { ...page, entries: page.entries.map((entry) => ({ ...entry, stream })) };
  },
});
const side = Schema.Literals([0, 1]);
const move = Arbitrary.schema(
  Schema.TaggedUnion({
    /** A job reads its ticket: a moment that a commit is older or newer than. */
    read: {},
    /** One publish. It can wait after it was sent, while the job reads, and its host can refuse the open or a commit, or lose a reply. */
    publish: {
      side,
      commits: Schema.Literals([0, 1, 2]),
      fate: Schema.Literals(["ends", "no open", "no commit", "no reply"]),
      waits: Schema.Boolean,
      onHand: Schema.Boolean,
    },
    /** Somebody points a branch at a commit with plain Git: one they made, or the other branch's. */
    byHand: { side, other: Schema.Boolean },
  }),
);

// Plants: name no commit for one kind of row at a time; date by the row where the request is older; take the last row that names it.
it.effect.prop(
  "CD1 property: a commit is newer than exactly the readings before the project first asked for it, made it or found it",
  {
    ...draws,
    moves: Arbitrary.array(move, { minLength: 5, maxLength: 12 }),
  },
  ({ moves, ...draw }) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      let now = 0;
      // The model: the moment each commit first came up, and the moment of each reading.
      const first = new Map<CommitId, number>();
      const readings: { readonly moment: number; readonly position: number }[] = [];
      const cameUp = (moment: number, ...commits: readonly (CommitId | undefined)[]) => {
        for (const commit of commits)
          if (commit && moment < (first.get(commit) ?? Infinity)) first.set(commit, moment);
      };
      const read = Effect.gen(function* () {
        const id = EntryId.make("read" + ++now);
        const { position } = yield* w.runner.append("readings", id, { type: "read", body: {} });
        readings.push({ moment: now, position });
      });
      const sides = [yield* w.site(), yield* w.site()].map((at) => ({
        at,
        head: undefined as CommitId | undefined,
        change: undefined as number | undefined,
      }));
      const handMade: CommitId[] = [];
      for (const next of moves) {
        if (next._tag === "read") yield* read;
        else if (next._tag === "byHand") {
          const { at } = sides[next.side]!;
          const theirs = next.other
            ? yield* w.headOf(sides[1 - next.side]!.at.branch)
            : yield* w.foreign([w.root], write("made", "hand" + ++now), "hand" + now);
          // A branch nobody made yet belongs to whoever makes it.
          if (!theirs || !(yield* w.headOf(at.branch))) continue;
          if (!next.other) handMade.push(theirs);
          yield* w.point(at.branch, theirs);
        } else {
          const mine = sides[next.side]!;
          const { at } = mine;
          const b = w.bindingOf(at, w.request());
          const sent = ++now;
          yield* w.runner.append(asksOf(InboxLedger.streamOf(at.name)), b.request, {
            type: "ask",
            body: {},
          });
          if (next.waits) yield* read;
          const moment = ++now;
          // Only a propose may ask for no commits: it opens the change for what is on the branch.
          const count = mine.change === undefined ? next.commits : Math.max(1, next.commits);
          const commits = Array.from({ length: count }, (_, n) => ({
            message: "commit " + moment + n,
            edit: write("made", moment + "-" + n),
          }));
          const own = mine.head;
          const base =
            own ??
            (next.onHand
              ? yield* w.foreign([w.root], write("made", "base" + moment), "base" + moment)
              : w.root);
          const ask =
            own && mine.change !== undefined
              ? w.push(commits, mine.change, own)
              : w.propose(commits, base);
          const before = w.movesOf(at.branch).length;
          const stood = yield* w.headOf(at.branch);
          const asks = () => w.rowsOf(outcomes);
          const askedOf = (rows: Effect.Success<ReturnType<typeof asks>>) =>
            rows.some(
              ({ type, body }) =>
                type === "asked" &&
                Schema.decodeUnknownSync(Schema.Struct({ request: Schema.String }))(body)
                  .request === b.request,
            );
          w.meet(
            next.fate === "ends"
              ? {}
              : next.fate === "no reply"
                ? { lose: { at: 0, how: "landed" } }
                : { refuse: { at: next.fate === "no open" ? count : 0 } },
          );
          const exit = yield* Effect.exit(w.publish(b, ask));
          const answer = Exit.isSuccess(exit) ? exit.value : yield* w.settle(b, ask);
          const made = w.movesOf(at.branch).slice(before);
          cameUp(sent, ...made);
          // A request that was never taken up names nothing by itself.
          if (askedOf(yield* asks())) cameUp(sent, base);
          if (answer._tag === "moved") cameUp(moment, stood, own);
          if (answer._tag === "pushed") mine.change = answer.change;
          mine.head = made.at(-1) ?? (answer._tag === "moved" ? stood : own);
          if (answer._tag === "pushed" && !made.length) mine.head = base;
        }
      }
      const dates = yield* w.runner
        .transaction((tx) => Publications.dates(withMail(tx)))
        .pipe(Effect.flatMap(Effect.fromResult));
      expect(new Set(dates.keys())).toEqual(new Set(first.keys()));
      for (const [commit, moment] of first)
        for (const reading of readings)
          expect(reading.position < dates.get(commit)!, commit).toBe(reading.moment < moment);
      for (const commit of handMade) expect(dates.has(commit)).toBe(first.has(commit));
    }),
  { arbitrary: { seed: 3858, runs: runsFor({ fast: 30, full: 120 }) } },
);

const at = (n: number) => CommitId.make(n.toString(16).padStart(40, "0"));
const claim = {
  project: "trial",
  repository: "local/try",
  name: "writer",
  id: "00000000-0000-4000-8000-000000000001",
};
const by = { ...claim, request: "request" };
const branch = "work/a";
const answered = (answer: Schema.Json) => ({ ...by, content: "content", answer, cause: null });
const deliveries = "os/deliveries";
/** Every kind of row alone: the commits its request asked for or made, and those it only found. */
const kinds: readonly (readonly [
  stream: string,
  type: string,
  body: { readonly [key: string]: Schema.Json },
  asked?: readonly CommitId[],
  found?: readonly CommitId[],
])[] = [
  [outcomes, "claimed", { ...claim, branch }],
  [
    outcomes,
    "asked",
    {
      ...by,
      branch,
      content: "content",
      program: "p",
      version: "v",
      job: "job",
      turn: "turn",
      senders: [],
      target: "main",
      title: null,
      branchIs: "new",
      parent: at(1),
      commits: [],
    },
    [at(1)],
  ],
  [
    outcomes,
    "opening",
    { ...by, branch, try: 1, program: "p", head: at(1), target: "main" },
    [at(1)],
  ],
  [outcomes, "settled", { ...by, branch, step: 1, commit: at(1), recovered: false }, [at(1)]],
  [outcomes, "opened", { ...by, branch, change: 1, recovered: false }],
  [
    outcomes,
    "answered",
    {
      ...answered({ _tag: "pushed", change: 1, patchSet: 1, commit: at(1), account: "bot" }),
      branch,
    },
    [at(1)],
  ],
  [
    outcomes,
    "answered",
    { ...answered({ _tag: "refused", why: "host", head: at(1) }), branch },
    [],
    [at(1)],
  ],
  [
    outcomes,
    "answered",
    { ...answered({ _tag: "moved", expected: at(1), found: at(2), head: at(3) }), branch },
    [],
    [at(1), at(2), at(3)],
  ],
  [outcomes, "outcome", { _tag: "RefMoved", at: at(1) }, [], [at(1)]],
  [outcomes, "outcome", { _tag: "Deleted" }],
  [deliveries, "found", { ...by, change: 1 }],
  [
    deliveries,
    "asked",
    {
      ...by,
      try: 1,
      change: 1,
      commit: at(1),
      ask: "ask",
      program: "p",
      version: "v",
      senders: [],
    },
    [at(1)],
  ],
  [deliveries, "answered", { ...by, try: 1, said: "QueueEntry", earlier: false }],
  [deliveries, "landed", { ...by, commit: at(1), merged: at(2) }, [at(1)], [at(2)]],
];

// Plant: name no commit for any one kind of row.
it.effect(
  "CD2 vector: each kind of row dates the commits it names, and an unreadable one is no answer",
  () =>
    Effect.gen(function* () {
      for (const [stream, type, body, asked = [], found = []] of kinds) {
        const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
        const add = (to: string, id: string, row: { type: string; body: Schema.Json }) =>
          Effect.map(ledger.append(to, EntryId.make(id), row), ({ position }) => position);
        const request = yield* add("inbox/writer", "request", { type: "addressed", body: {} });
        const tagged = type === "outcome" ? body : { _tag: type, ...body };
        const row = yield* add(stream, "row", { type, body: tagged });
        const dates = ledger.transaction((tx) => Publications.dates(tx));
        expect(Result.getOrThrow(yield* dates), JSON.stringify(tagged)).toEqual(
          new Map([
            ...asked.map((c) => [c, request] as const),
            ...found.map((c) => [c, row] as const),
          ]),
        );
        yield* add(stream, "broken", { type, body: {} });
        expect(Result.isFailure(yield* dates)).toBe(true);
      }
    }),
);
