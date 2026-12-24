// The laws of `push` and `check_push` where their host answers: which commits of a verified edit go out, and what proves that they got there.
// Every step is the real program on the real project runner, over the local code host, so each saved row is one the product wrote. What the
// writer says goes through the hands of the law, which can change it, repeat it or keep it back.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as changerequest from "@kalfa/fabrika/changerequest";
import { isReceiptFor } from "@kalfa/fabrika/changerequest";
import { child, EntryId, EntryName } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";

import {
  type Job,
  type Life,
  living,
  points,
  quiet,
  scene,
  type Scene,
} from "./Pushes.test-support.ts";

const law = <A, E, R>(run: (s: Scene) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(scene, run).pipe(
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
  );
const own = `fabrikalfa/tea-`;
type Event = { readonly name: string; readonly data: Schema.JsonObject };
const eventOf = Schema.decodeUnknownSync(
  Schema.Struct({ name: Schema.String, data: Schema.JsonObject }),
);

type Made = Effect.Success<ReturnType<Scene["verified"]>>;
const submitOf = ({ edit, check }: Made) => ({
  _tag: "submit",
  data: { edit: edit as unknown as Schema.JsonObject, check },
});
type Reads = "publisher" | "writer" | "receipts" | "sent";
/** One job in the hands of a law, with how many events of each step it has read. */
const hands = Effect.fnUntraced(function* (
  s: Scene,
  life: Life,
  ticket: number,
  /** The same job in an earlier life, and what the law has read of it. */
  before?: { readonly job: Job; readonly read: Record<Reads, number> },
) {
  const job = before?.job ?? (yield* life.start("handed", ticket));
  const steps = {
    publisher: yield* life.step(job.to.id, "publisher"),
    writer: yield* life.step(job.to.id, "writer"),
    receipts: yield* life.step(job.to.id, "receipts"),
  };
  const read = { publisher: 0, writer: 0, receipts: 0, sent: 0, ...before?.read };
  const send = (message: Schema.Json) =>
    Effect.gen(function* () {
      const id = `t${ticket}-${++read.sent}`;
      yield* life.send(job, id, message);
      return id;
    });
  /** The next event of a step. */
  const next = (step: keyof typeof steps) =>
    Effect.map(steps[step].told(++read[step]), (all) => eventOf(all.at(-1)));
  /** Whether a step told nothing that the law has not read, however long it had. */
  const silent = (step: keyof typeof steps) =>
    Effect.andThen(
      quiet,
      Effect.map(steps[step].events, (all) => all.length === read[step]),
    );
  /** Tells `check_push` what the writer said, or what a law makes of it. */
  const report = ({ name, data }: Event) =>
    send({
      _tag: name,
      data:
        name === "pushed"
          ? {
              repository: data["repository"]!,
              change: data["change"]!,
              patchSet: data["patchSet"]!,
              commit: data["commit"]!,
            }
          : name === "refused"
            ? { request: data["request"]!, why: data["why"]! }
            : { request: data["request"]! },
    });
  const submit = (made: Made) => send(submitOf(made));
  /** The commits the bot put on the branch, oldest first, as the branch itself has them. */
  const branch = s.historyOf(own + ticket, s.root);
  /** The saved rows of this job's pushes: what it was told to send, and how that ended. */
  const rows = Effect.map(life.rows("pushes/trial"), (all) => {
    const given = all.filter((row) => row["script"] === job.to.id);
    const mine = new Set(given.map((row) => row["request"]));
    return [...given, ...all.filter((row) => mine.has(row["given"]))];
  });
  return { job, read, steps, send, next, silent, report, submit, branch, rows };
});
type Hands = Effect.Success<ReturnType<typeof hands>>;
/** What `push` said, once it is on its way to the writer. */
const passed = Effect.fnUntraced(function* (h: Hands) {
  const asked = yield* h.next("publisher");
  if (asked.name === "push") yield* h.send({ _tag: "push", data: asked.data });
  return asked;
});
/** Takes one edit from its check to its end. */
const whole = Effect.fnUntraced(function* (
  h: Hands,
  made: Effect.Success<ReturnType<Scene["verified"]>>,
) {
  yield* h.submit(made);
  const asked = yield* passed(h);
  const said = yield* h.next("writer");
  yield* h.report(said);
  return { asked, said, checked: yield* h.next("receipts") };
});

const ends = [...points, "it was told on"] as const;
/** The first push of a job opens the change, and the others add to it. So each point comes in both orders. */
const orders = [ends, ends.toReversed()];
// Plants (R1): save `given` after the answer; save `ended` after the event. Both rows are what a new life finds.
it.effect.each(orders.map((order) => [order[0], order] as const))(
  "R1 a push that is cut off at any point is made once, checked once and paid for never, and the next edit adds exactly its rest: from `%s`",
  ([, order]) =>
    law((s) =>
      Effect.gen(function* () {
        let line: Effect.Success<ReturnType<Scene["commits"]>> = [];
        let job: Job | undefined;
        for (const [n, point] of order.entries()) {
          line = [...line, ...(yield* s.commits(line.at(-1)?.commit ?? s.root, ["a" + n, "b"]))];
          yield* living(s.life, (life) =>
            Effect.gen(function* () {
              job ??= yield* life.start("wired", 1);
              const made = yield* s.verified(life, job, line);
              const receipts = yield* life.step(job.to.id, "receipts");
              const stopped =
                point === "it was told on" ? receipts.told(n + 1) : yield* s.stopAt(point);
              yield* life.send(job, "submit-" + n, {
                _tag: "submit",
                data: { edit: made.edit as unknown as Schema.JsonObject, check: made.check },
              });
              yield* stopped;
            }),
          );
          s.goOn();
          yield* living(s.life, (life) =>
            Effect.gen(function* () {
              const receipts = yield* life.step(job!.to.id, "receipts");
              const told = yield* receipts.told(n + 1);
              yield* quiet;
              const branch = yield* s.historyOf(job!.branch, s.root);
              const head = branch.at(-1)!.id;
              // The host made each commit once: the branch has the line and nothing beside it.
              expect(branch, point).toHaveLength(line.length);
              expect(yield* receipts.events, point).toHaveLength(n + 1);
              expect(told.at(-1), point).toMatchObject({ name: "pushed", data: { commit: head } });
              const rows = yield* life.rows("pushes/trial");
              const given = rows.filter(({ _tag }) => _tag === "given");
              expect(given, point).toHaveLength(n + 1);
              expect(given[n]!["commits"], point).toEqual(
                line.slice(-2).map(({ commit }) => commit),
              );
              expect(rows, point).toHaveLength(2 * (n + 1));
              const asked = (yield* life.rows("os/branch-outcomes")).filter(
                ({ _tag }) => _tag === "asked",
              );
              expect(asked, point).toHaveLength(n + 1);
              expect(yield* life.rows("os/turns"), point).toEqual([]);
            }),
          );
        }
      }),
    ),
  120_000,
);

/** Each step adds commits to the job's line, and the host then takes this many writes. An open is one write too. */
const Step = Schema.Struct({
  adds: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  takes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 })),
});
type Step = typeof Step.Type;
/** What every run must have met. */
const fixed: readonly (readonly Step[])[] = [
  // Nothing lands, then all of it, then a fix.
  [
    { adds: 3, takes: 0 },
    { adds: 0, takes: 7 },
    { adds: 3, takes: 7 },
  ],
  // It stops in the middle, in the middle of the rest, and then goes on with a fix.
  [
    { adds: 3, takes: 1 },
    { adds: 0, takes: 1 },
    { adds: 2, takes: 7 },
    { adds: 0, takes: 7 },
  ],
  // Every commit lands and only the open is refused.
  [
    { adds: 2, takes: 2 },
    { adds: 0, takes: 7 },
    { adds: 2, takes: 1 },
    { adds: 1, takes: 7 },
  ],
];

/** Takes one job through its edits, and says which kinds of push it met. */
const goes = Effect.fnUntraced(function* (
  s: Scene,
  life: Life,
  ticket: number,
  steps: readonly Step[],
) {
  const met = new Set<string>();
  const h = yield* hands(s, life, ticket);
  let line: Effect.Success<ReturnType<Scene["commits"]>> = [];
  let opened = false;
  for (const [at, { adds, takes }] of steps.entries()) {
    const what = JSON.stringify({ steps, at });
    // Every second commit has the files of the one before the last, so two commits of a line share a tree.
    const texts = Array.from({ length: at ? adds : Math.max(1, adds) }, (_, k) =>
      (line.length + k) % 2 ? "b" : "a",
    );
    line = [...line, ...(yield* s.commits(line.at(-1)?.commit ?? s.root, texts))];
    const made = yield* s.verified(life, h.job, line);
    const { job, turn } = made.edit;
    const before = yield* h.branch;
    const rest = line.slice(before.length).map(({ commit }) => commit);
    const head = before.at(-1)?.id;
    s.takes(takes);
    yield* h.submit(made);
    const asked = yield* passed(h);
    if (opened && rest.length === 0) {
      met.add("nothing new");
      expect(asked, what).toEqual({ name: "stuck", data: { why: "empty" } });
      continue;
    }
    expect(asked, what).toEqual(
      opened
        ? { name: "push", data: { job, turn, parent: head, commits: rest } }
        : { name: "propose", data: { job, turn, base: head ?? s.root, commits: rest } },
    );
    met.add(
      opened
        ? adds < rest.length
          ? "the rest of an old edit with a fix"
          : "a fix"
        : head === undefined
          ? "a first edit"
          : rest.length
            ? "the rest of a first edit"
            : "only the open",
    );
    if (new Set(line.map(({ tree }) => tree)).size < line.length) met.add("one tree twice");
    const said = yield* h.next("writer");
    yield* h.report(said);
    const checked = yield* h.next("receipts");
    // Read from the branch itself: it has what was there, and exactly the writes that the host took.
    const after = yield* h.branch;
    expect(after.length, what).toBe(before.length + Math.min(takes, rest.length));
    expect(after.slice(0, before.length), what).toEqual(before);
    if (takes >= rest.length + (opened ? 0 : 1)) {
      opened = true;
      const commit = after.at(-1)!.id;
      expect(said, what).toMatchObject({ name: "pushed", data: { commit } });
      expect(checked, what).toEqual({ name: "pushed", data: { commit } });
    } else expect(checked, what).toEqual({ name: "stuck", data: { why: "host" } });
  }
  return met;
});
// Plants (P1): count a commit as landed by its tree; count what was asked for and not what landed; use the edit's own parent always.
// Plant (P3): send the empty list.
// Plant (R2): send the whole edit again.
it.effect(
  "P1, P3 and R2 a push names exactly the commits of its edit that are not on the branch, from the commit the branch is at, whatever stopped the pushes before it",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const met: string[] = [];
        for (const [n, steps] of fixed.entries()) met.push(...(yield* goes(s, life, n + 1, steps)));
        expect([...new Set(met)].toSorted()).toEqual([
          "a first edit",
          "a fix",
          "nothing new",
          "one tree twice",
          "only the open",
          "the rest of a first edit",
          "the rest of an old edit with a fix",
        ]);
      }),
    ),
  60_000,
);
it.effect.prop(
  "P1, P3 and R2 the same for any edits, and any number of writes that the host takes",
  { steps: Arbitrary.array(Arbitrary.schema(Step), { minLength: 2, maxLength: 3 }) },
  ({ steps }) => law((s) => Effect.flatMap(s.life, (life) => goes(s, life, 1, steps))),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) }, timeout: 60_000 },
);

// Plant (P2): do not wait for the push before it; or wait for the writer only, and not for the check of what it said.
it.effect(
  "P2 one push at a time: a second edit waits until the first push has its checked end, whatever that end is",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        for (const [n, takes] of [0, 2, 9].entries()) {
          const h = yield* hands(s, life, n + 1);
          const first = yield* s.commits(s.root, ["a", "b"]);
          const all = [...first, ...(yield* s.commits(first[1]!.commit, ["c"]))];
          s.takes(takes);
          yield* s.hold;
          yield* h.submit(yield* s.verified(life, h.job, first));
          yield* h.next("publisher");
          yield* s.held;
          yield* h.submit(yield* s.verified(life, h.job, all));
          expect(yield* h.silent("publisher"), "the writer works").toBe(true);
          expect(yield* h.rows).toHaveLength(1);
          yield* s.release;
          const said = yield* h.next("writer");
          expect(yield* h.silent("publisher"), "nobody checked it").toBe(true);
          yield* h.report(said);
          yield* h.next("receipts");
          const branch = yield* h.branch;
          const data = {
            ...(takes === 9
              ? { parent: branch.at(-1)!.id }
              : { base: branch.at(-1)?.id ?? s.root }),
            commits: all.slice(branch.length).map(({ commit }) => commit),
          };
          expect(branch).toHaveLength(Math.min(takes, 2));
          expect(yield* passed(h)).toMatchObject({ name: takes === 9 ? "push" : "propose", data });
          yield* h.next("writer");
        }
      }),
    ),
  60_000,
);

const orders3 = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
] as const;
// Plants (P2): let whichever looks first go; go by the newest; keep the order in memory.
it.effect.each(
  (["behind a push that still runs", "all at once", "after a restart"] as const).flatMap((how) =>
    orders3.map((order) => [how, order] as const),
  ),
)(
  "P2 edits that wait go out one by one in the order they came, whatever order the host looks in: %s, %j",
  ([how, order]) =>
    law((s) =>
      Effect.gen(function* () {
        const what = JSON.stringify(order);
        const line = yield* s.commits(s.root, ["a", "b", "c", "d"]);
        const turns = new Map<string, number>();
        s.lets((edit) => turns.get(edit) ?? 0);
        const sent: string[] = [];
        const asked: string[] = [];
        let job: Job | undefined;
        const first = Effect.fnUntraced(function* (life: Life) {
          const own = (job = yield* life.start("wired", 1));
          if (how !== "all at once") yield* s.hold;
          // All at once, the first one is as late as any of the others.
          const late = how === "all at once" ? [order[1], ...order] : [0, ...order];
          for (const k of line.keys()) {
            const made = yield* s.verified(life, own, line.slice(0, k + 1));
            if (how === "after a restart") asked.push(made.edit.request);
            else turns.set(made.edit.request, late[k]! * 400);
            sent.push(made.edit.turn);
            yield* life.send(own, `submit-${k}`, {
              _tag: "submit",
              data: { edit: made.edit as unknown as Schema.JsonObject, check: made.check },
            });
            if (k === 0 && how !== "all at once") yield* s.held;
          }
        });
        const rest = Effect.fnUntraced(function* (life: Life) {
          const publisher = yield* life.step(job!.to.id, "publisher");
          const receipts = yield* life.step(job!.to.id, "receipts");
          const told = (yield* publisher.told(4)).map((event) => eventOf(event));
          expect(told, what).toMatchObject(
            line.map(({ commit }, k) => ({
              name: k ? "push" : "propose",
              data: { turn: sent[k], commits: [commit] },
            })),
          );
          const ends = (yield* receipts.told(4)).map((event) => eventOf(event));
          expect(
            ends.map(({ name }) => name),
            what,
          ).toEqual(Array(4).fill("pushed"));
          const branch = yield* s.historyOf(job!.branch, s.root);
          expect(
            branch.map(({ id }) => id),
            what,
          ).toEqual(ends.map(({ data }) => data["commit"]));
        });
        if (how === "after a restart") {
          yield* living(s.life, (life) => Effect.andThen(first(life), quiet));
          yield* s.release;
          for (const [k, request] of asked.slice(1).entries()) turns.set(request, order[k]! * 400);
          yield* living(s.life, rest);
        } else
          yield* living(s.life, (life) =>
            Effect.gen(function* () {
              yield* first(life);
              if (how !== "all at once") yield* Effect.andThen(quiet, s.release);
              yield* rest(life);
            }),
          );
      }),
    ),
  60_000,
);

// Plants (P2): forget what an edit was told; wait for every edit that came before.
it.effect(
  "P2 an older edit that ends as `stuck` holds no newer one back: another job had the ticket, nothing is new, or the branch was moved",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const line = yield* s.commits(s.root, ["a", "b", "c"]);
        const h = yield* hands(s, life, 1);
        const upTo = (n: number) => s.verified(life, h.job, line.slice(0, n));
        // This edit is a true one, and was told `stuck` only while the ticket was away.
        s.retake(1, h.job.to.id, 2);
        const early = yield* upTo(1);
        s.retake(1, h.job.to.id, 1);
        yield* h.submit(early);
        expect(yield* h.next("publisher")).toEqual({ name: "stuck", data: { why: "edit" } });
        s.retake(1, h.job.to.id, 2);
        const first = yield* upTo(1);

        yield* s.hold;
        yield* h.submit(first);
        expect(yield* passed(h)).toMatchObject({
          name: "propose",
          data: { turn: first.edit.turn },
        });
        yield* s.held;
        const [same, second, third, fourth] = [
          yield* upTo(1),
          yield* upTo(2),
          yield* upTo(3),
          yield* upTo(3),
        ];
        s.lets((edit) => (edit === same.edit.request ? 900 : 0));
        for (const made of [same, second, third, fourth]) yield* h.submit(made);
        yield* s.release;
        yield* h.report(yield* h.next("writer"));
        expect(yield* h.next("receipts")).toMatchObject({ name: "pushed" });
        expect(yield* h.next("publisher")).toEqual({ name: "stuck", data: { why: "empty" } });
        const asked = yield* h.next("publisher");
        expect(asked).toMatchObject({ name: "push", data: { turn: second.edit.turn } });
        yield* s.foreign(own + 1);
        yield* h.send({ _tag: "push", data: asked.data });
        yield* h.report(yield* h.next("writer"));
        expect(yield* h.next("receipts")).toEqual({ name: "stuck", data: { why: "moved" } });
        for (const _ of [third, fourth])
          expect(yield* h.next("publisher")).toEqual({ name: "stuck", data: { why: "moved" } });
      }),
    ),
  60_000,
);

// Plants (P2): wait for every edit that came before; leave out who may still be told; leave out what a step set aside; leave out whose step; ask about the first of them alone.
it.effect.each([
  "its sender may not use the project any more",
  "two of them at once, whose sender may not use the project any more",
  "its step set it aside",
  "it is another job's",
  "it is not the saved request any more",
] as const)("P2 an older edit that will never go holds no newer one back: %s", (how) =>
  law((s) =>
    Effect.gen(function* () {
      const two = how === "two of them at once, whose sender may not use the project any more";
      const lost = two || how === "its sender may not use the project any more";
      const line = yield* s.commits(s.root, ["a", "b", "c"]);
      yield* s.hold;
      const [h, olders, last] = yield* living(s.life, (life) =>
        Effect.gen(function* () {
          const other = how === "it is another job's" ? yield* hands(s, life, 2) : undefined;
          const h = yield* hands(s, life, 1);
          const upTo = (job: Job, n: number) => s.verified(life, job, line.slice(0, n));
          yield* h.submit(yield* upTo(h.job, 1));
          yield* h.next("publisher");
          yield* s.held;
          const older = yield* upTo((other ?? h).job, 2);
          const olders = two ? [older, yield* upTo(h.job, 2)] : [older];
          if (!lost) {
            if (how !== "it is not the saved request any more")
              s.lets((edit) => (edit === older.edit.request ? "never" : 0));
            yield* (other ?? h).submit(older);
            yield* quiet;
          }
          const [last] = (yield* s.inbox(life, h.steps.publisher.name)).slice(-1);
          return [h, olders, last!] as const;
        }),
      );
      if (how === "its step set it aside") yield* s.setAside(last);
      if (how === "it is not the saved request any more") s.mangles(last);
      if (lost)
        yield* living(s.another, (life) =>
          Effect.gen(function* () {
            for (const [k, older] of olders.entries())
              yield* life.sendTo(h.job, "publisher", `by-hand-${k}`, submitOf(older));
            yield* quiet;
            yield* life.revoke;
          }),
        );
      yield* s.release;
      yield* living(s.life, (life) =>
        Effect.gen(function* () {
          const now = yield* hands(s, life, 1, h);
          const newer = yield* s.verified(life, h.job, line);
          yield* now.submit(newer);
          yield* now.report(yield* now.next("writer"));
          expect(yield* now.next("receipts")).toMatchObject({ name: "pushed" });
          expect(yield* now.next("publisher")).toMatchObject({
            name: "push",
            data: { turn: newer.edit.turn, commits: line.slice(1).map(({ commit }) => commit) },
          });
        }),
      );
    }),
  ),
);

const ID = "0123456789abcdef0123456789abcdef01234567";
/** Rows as they were saved before the checks moved to the pack, as text. */
const givenRow = (script: string, request: string, on: string, commits: readonly string[]) =>
  `{"_tag":"given","request":"${request}","script":"${script}","edit":"write-0","job":"${script}","turn":"turn-0","kind":"push","on":"${on}","commits":${JSON.stringify(commits)}}`;
const readRow = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.StructWithRest(
      Schema.Struct({
        _tag: Schema.String,
        request: Schema.String,
        given: Schema.optionalKey(Schema.String),
      }),
      [Schema.Record(Schema.String, Schema.Json)],
    ),
  ),
);
/** Each place of a row that holds a commit, with the row that has this one there. */
const holding = {
  "the commit it stands on": (script, request, commit) => givenRow(script, request, commit, [ID]),
  "its list": (script, request, commit) => givenRow(script, request, ID, [ID, commit]),
  "the commit that landed": (_, request, commit) =>
    `{"_tag":"ended","given":"${request}","request":"report-${request}","end":{"_tag":"pushed","change":7,"patchSet":2,"commit":"${commit}"}}`,
} satisfies Record<string, (script: string, request: string, commit: string) => string>;
// Plants (R): ask for uppercase ids in `checks.ts`; take any text as a commit in `Pushes.ts`.
it.effect.each(Object.entries(holding))(
  "R rows saved before the checks moved to the pack are read whole, and a bad commit in one stops the reader: %s",
  ([, row]) =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const script = h.job.to.id;
        const put = (text: string) => {
          const body = readRow(text);
          const id = child(EntryName.make(body._tag), EntryId.make(body.given ?? body.request));
          return life.ledger.append("pushes/trial", id, { type: body._tag, body: { ...body } });
        };
        const made = yield* s.verified(life, h.job, yield* s.commits(s.root, ["a"]));
        // What each submit below was told in an earlier life. `push` says the same again.
        yield* put(givenRow(script, "one", ID, [ID, ID]));
        yield* put(givenRow(script, "two", ID, [ID]));
        yield* put(row(script, "old", ID));
        yield* life.sendTo(h.job, "publisher", "one", submitOf(made));
        expect(yield* h.next("publisher")).toEqual({
          name: "push",
          data: { job: script, turn: "turn-0", parent: ID, commits: [ID, ID] },
        });
        yield* put(row(script, "broken", ID.slice(1)));
        yield* life.sendTo(h.job, "publisher", "two", submitOf(made));
        expect(yield* h.silent("publisher")).toBe(true);
      }),
    ),
);

// Plant (P2): count only the requests of this script.
it.effect(
  "P2 a push also waits for a request that a person sent to the writer, and counts what it landed",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a"]);
        yield* whole(h, yield* s.verified(life, h.job, line));
        const all = [...line, ...(yield* s.commits(line[0]!.commit, ["b"]))];
        const made = yield* s.verified(life, h.job, all);
        const { job, turn } = made.edit;
        yield* s.hold;
        yield* life.sendTo(h.job, "writer", "by-hand", {
          _tag: "push",
          data: { job, turn, parent: (yield* h.branch)[0]!.id, commits: [all[1]!.commit] },
        });
        yield* s.held;
        yield* h.submit(made);
        expect(yield* h.silent("publisher")).toBe(true);
        yield* s.release;
        expect(yield* h.next("publisher")).toEqual({ name: "stuck", data: { why: "empty" } });
        expect(yield* h.branch).toHaveLength(2);
      }),
    ),
);

// Plant (P4): believe the `check` that the event names; leave out one of the other questions.
it.effect(
  "P4 only an edit of this job that the project's own row says was verified goes out, and only while the job holds its ticket",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const other = yield* hands(s, life, 2);
        const line = yield* s.commits(s.root, ["a", "b"]);
        const good = yield* s.verified(life, h.job, line);
        const second = yield* s.verified(life, h.job, line);
        const { edit } = good;
        const cases: readonly (readonly [string, typeof good, (() => void)?])[] = [
          ["never checked", yield* s.verified(life, h.job, line, { checked: false })],
          [
            "checked, and not verified",
            yield* s.verified(life, h.job, line, { checked: "failed" }),
          ],
          ["no such check", { ...good, check: "check-0" }],
          ["the check of another edit", { ...good, check: second.check }],
          ["no such edit", { ...good, edit: { ...edit, request: "write-0" } }],
          ["fewer commits", { ...good, edit: { ...edit, commits: [edit.commits[0]] } }],
          ["another parent", { ...good, edit: { ...edit, parent: edit.commits[0].commit } }],
          ["another turn", { ...good, edit: { ...edit, turn: second.edit.turn } }],
          ["another job's name", { ...good, edit: { ...edit, job: other.job.to.id } }],
          ["another job's edit", yield* s.verified(life, other.job, line)],
          ["another job has the ticket", good, () => s.retake(1, other.job.to.id, 1)],
          ["the job took it again", good, () => s.retake(1, h.job.to.id, 2)],
        ];
        for (const [label, made, change] of cases) {
          change?.();
          yield* h.submit(made);
          expect(yield* h.next("publisher"), label).toEqual({
            name: "stuck",
            data: { why: "edit" },
          });
          expect(yield* h.rows, label).toEqual([]);
        }
        s.retake(1, h.job.to.id, 1);
        yield* h.submit(good);
        expect(yield* h.next("publisher")).toMatchObject({ name: "propose" });
      }),
    ),
  60_000,
);

const none = (commit: unknown) => [
  "proof that " + String(commit).slice(0, 7) + " is this job's push",
];
const another = (commit: unknown) => [
  "the project's records name another push than " + String(commit).slice(0, 7),
];
/** A saved `pushed` event of the writer. */
const pushed = (data: Schema.JsonObject) => data as unknown as Parameters<typeof isReceiptFor>[0];
/** The receipt that such an event is for: what was pushed, and who asked. */
const receipt = (data: Schema.JsonObject) => {
  const { repository, change, patchSet, commit, asker } = pushed(data);
  return { repository, change, patchSet, commit, ...asker } as Parameters<typeof isReceiptFor>[1];
};
/** What a law finds after a report that is not true: no event ever, one sentence, and a line in the log only when the records differ. */
const unproven = Effect.fnUntraced(function* (
  s: Scene,
  h: Hands,
  said: Event,
  words: typeof none,
  what: string,
) {
  const logged = s.logs.length;
  const before = (yield* h.rows).length;
  const waits = yield* h.steps.receipts.waits;
  yield* h.report(said);
  expect(yield* h.silent("receipts"), what).toBe(true);
  // A room shows the same sentence once.
  expect(new Set(yield* h.steps.receipts.waits), what).toEqual(
    new Set([...waits, ...words(said.data["commit"])]),
  );
  expect((yield* h.rows).length, what).toBe(before);
  const lines = s.logs.slice(logged);
  expect(lines.length, what).toBe(words === another ? 1 : 0);
  // Both sides, by their ids alone.
  for (const line of lines) {
    expect(line, what).toContain(String(said.data["commit"]));
    expect(line, what).toContain("recorded");
  }
});

// Plants (C1): take the fields of the event as proof; look for the commit alone; leave out who sent the request; say the first sentence for
// a contradiction. Plant (C2): leave out the turn. Plant (C3): compare the job and not the edit.
it.effect(
  "C1, C2 and C3 a push is checked only when every field of its receipt is what the records say of the newest edit's push, just as `isReceiptFor` tells",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a", "b"]);
        const first = yield* s.verified(life, h.job, line);
        yield* h.submit(first);
        yield* h.next("publisher");
        const one = yield* h.next("writer");
        const want = receipt(one.data);
        const other = yield* hands(s, life, 2);
        const theirs = (yield* whole(
          other,
          yield* s.verified(life, other.job, yield* s.commits(s.root, ["c"])),
        )).said;
        // One field of the report at a time, and another job's report whole.
        const changed: readonly (readonly [string, Event, typeof none])[] = [
          ["repository", { ...one, data: { ...one.data, repository: "example/other" } }, another],
          ["change", { ...one, data: { ...one.data, change: want.change + 5 } }, another],
          ["patchSet", { ...one, data: { ...one.data, patchSet: want.patchSet + 5 } }, another],
          ["commit", { ...one, data: { ...one.data, commit: line[0]!.commit } }, another],
          ["job", theirs, another],
          [
            "no record at all",
            { ...one, data: { ...one.data, commit: "0".repeat(40), change: 99 } },
            none,
          ],
        ];
        for (const [what, said, words] of changed) {
          expect(isReceiptFor(pushed(said.data), want), what).toBe(false);
          yield* unproven(s, h, said, words, what);
        }
        expect(isReceiptFor(pushed(one.data), want)).toBe(true);
        yield* h.report(one);
        expect(yield* h.next("receipts")).toEqual({
          name: "pushed",
          data: { commit: want.commit },
        });
        // The same report again is no second push, and nothing to wait for.
        const waits = yield* h.steps.receipts.waits;
        yield* h.report(one);
        expect(yield* h.silent("receipts")).toBe(true);
        expect(yield* h.steps.receipts.waits).toEqual(waits);

        // The next edit's commits are on the branch by a request that this script did not send: only its sender and its id differ.
        const all = [...line, ...(yield* s.commits(line[1]!.commit, ["d"]))];
        const fix = yield* s.verified(life, h.job, all);
        yield* h.submit(fix);
        const asked = yield* h.next("publisher");
        yield* life.sendTo(h.job, "writer", "by-hand", { _tag: "push", data: asked.data });
        const byHand = yield* h.next("writer");
        const { request: _, ...rest } = receipt(byHand.data);
        expect(rest).toMatchObject({ job: fix.edit.job, turn: fix.edit.turn });
        const wanted = { ...rest, request: "the script's own" as typeof want.request };
        expect(isReceiptFor(pushed(byHand.data), wanted)).toBe(false);
        yield* unproven(s, h, byHand, another, "request");

        // Two edits of one line, by two turns. The script sends the commits of the one with the turn of the other.
        const third = yield* hands(s, life, 3);
        const short = yield* s.commits(s.root, ["e"]);
        const meant = yield* s.verified(life, third.job, short);
        yield* whole(third, meant);
        const longer = [...short, ...(yield* s.commits(short[0]!.commit, ["f"]))];
        const [mine, twin] = [
          yield* s.verified(life, third.job, longer),
          yield* s.verified(life, third.job, longer),
        ];
        yield* third.submit(mine);
        const told = yield* third.next("publisher");
        yield* third.send({ _tag: "push", data: { ...told.data, turn: twin.edit.turn } });
        const swapped = yield* third.next("writer");
        const { turn: said, ...same } = receipt(swapped.data);
        expect(said).toBe(twin.edit.turn);
        expect(isReceiptFor(pushed(swapped.data), { ...same, turn: mine.edit.turn })).toBe(false);
        yield* unproven(s, third, swapped, another, "turn");
      }),
    ),
  60_000,
);

// Plant (C3): compare the job and not the edit.
it.effect(
  "C2 and C3 a late report of an earlier edit is not taken for the push of a newer one, though the job is the same",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a"]);
        const first = yield* whole(h, yield* s.verified(life, h.job, line));
        const all = [...line, ...(yield* s.commits(line[0]!.commit, ["b"]))];
        yield* h.submit(yield* s.verified(life, h.job, all));
        yield* s.hold;
        yield* passed(h);
        yield* s.held;
        const waits = yield* h.steps.receipts.waits;
        yield* h.report(first.said);
        expect(yield* h.silent("receipts")).toBe(true);
        expect(yield* h.steps.receipts.waits).toEqual(waits);
        expect((yield* h.rows).filter(({ _tag }) => _tag === "ended")).toHaveLength(1);
        yield* s.release;
        const second = yield* h.next("writer");
        expect(isReceiptFor(pushed(second.data), receipt(first.said.data))).toBe(false);
        yield* h.report(second);
        expect(yield* h.next("receipts")).toEqual({
          name: "pushed",
          data: { commit: second.data["commit"] },
        });
      }),
    ),
  60_000,
);

// Plants (C1): end the work when a look fails, or when it dies.
it.effect(
  "C1 a push whose records cannot be read is waited for, and is checked once they can be read again",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        let line: Effect.Success<ReturnType<Scene["commits"]>> = [];
        for (const how of ["fails", "dies"] as const) {
          line = [...line, ...(yield* s.commits(line.at(-1)?.commit ?? s.root, [how]))];
          const made = yield* s.verified(life, h.job, line);
          s.breaks(how);
          yield* h.submit(made);
          expect(yield* h.silent("publisher"), how).toBe(true);
          s.breaks(undefined);
          yield* passed(h);
          const said = yield* h.next("writer");
          s.breaks(how);
          yield* h.report(said);
          expect(yield* h.silent("receipts"), how).toBe(true);
          const commit = said.data["commit"];
          expect(yield* h.steps.receipts.waits, how).toEqual(none(commit));
          s.breaks(undefined);
          expect(yield* h.next("receipts"), how).toEqual({ name: "pushed", data: { commit } });
          yield* quiet;
          expect(yield* h.steps.receipts.waits, how).toEqual([]);
        }
      }),
    ),
);

// Plants (C1): tell a push on for each report of it; let any report end it.
it.effect.each(["the false one looks first", "the true one looks first"] as const)(
  "C1 reports that wait together end the push once, by the true one: %s",
  (how) =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a", "b"]);
        yield* h.submit(yield* s.verified(life, h.job, line.slice(0, 1)));
        yield* h.next("publisher");
        const said = yield* h.next("writer");
        const { request, commit } = receipt(said.data);
        const wrong = { name: "refused", data: { request, why: "busy" } };
        s.breaks("fails");
        const all = [wrong, said, said, { name: "moved", data: { request } }];
        for (const each of how === "the false one looks first" ? all : all.toReversed())
          yield* h.report(each);
        expect(yield* h.silent("receipts")).toBe(true);
        s.breaks(undefined);
        expect(yield* h.next("receipts")).toEqual({ name: "pushed", data: { commit } });
        expect(yield* h.silent("receipts")).toBe(true);
        expect((yield* h.rows).filter(({ _tag }) => _tag === "ended")).toHaveLength(1);
        // The ones that lost do not count for the next push either.
        yield* h.submit(yield* s.verified(life, h.job, line));
        yield* passed(h);
        const next = yield* h.next("writer");
        yield* h.report(next);
        expect(yield* h.next("receipts")).toEqual({
          name: "pushed",
          data: { commit: next.data["commit"] },
        });
      }),
    ),
);

// Plant (C1): take a push that has no record.
it.effect(
  "C1 a push that nobody asked this script for, and rows that do not read, are waited for without a word",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a"]);
        const { said } = yield* whole(h, yield* s.verified(life, h.job, line));
        // By plain Git, so no row of the bot knows it.
        const commit = yield* s.foreign(own + 1);
        yield* unproven(
          s,
          h,
          { ...said, data: { ...said.data, commit, patchSet: 2 } },
          none,
          "by hand",
        );
        const all = [...line, ...(yield* s.commits(line[0]!.commit, ["b"]))];
        yield* life.ledger.append("pushes/trial", EntryId.make("odd"), { type: "odd", body: {} });
        const logged = s.logs.length;
        yield* h.report(said);
        yield* h.submit(yield* s.verified(life, h.job, all));
        expect(yield* h.silent("receipts")).toBe(true);
        expect(yield* h.silent("publisher")).toBe(true);
        expect((yield* h.steps.receipts.waits).at(-1)).toBe(none(said.data["commit"])[0]);
        expect(s.logs.slice(logged).join()).toContain("push pending");
      }),
    ),
);

// Plant (R2): keep a list of the reasons, and drop one that is not in it.
it.effect(
  "R2 every reason that the writer has is handed on as it is, also with no row of the host's",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a", "b"]);
        const { why: known } = changerequest.declaration.events.refused.fields;
        let earlier: Event | undefined;
        for (const why of known.literals) {
          s.hears({ refuse: why });
          yield* h.submit(yield* s.verified(life, h.job, line));
          expect(yield* h.next("publisher"), why).toMatchObject({
            name: "propose",
            data: { base: s.root, commits: line.map(({ commit }) => commit) },
          });
          const said = yield* h.next("writer");
          expect(said, why).toMatchObject({ name: "refused", data: { why } });
          // They are about other requests, so they end nothing. The writer did say the second one, of the push before.
          yield* h.report({ name: "refused", data: { request: "another", why } });
          if (earlier) yield* h.report(earlier);
          yield* h.report(said);
          earlier = said;
          expect(yield* h.next("receipts"), why).toEqual({ name: "stuck", data: { why } });
        }
        expect(yield* h.silent("receipts")).toBe(true);
        expect(yield* h.branch).toEqual([]);
        expect(yield* life.rows("os/branch-outcomes")).toEqual([]);
      }),
    ),
  60_000,
);

/** A report that no record holds: nothing is told, no end is saved, and nobody is warned, since the true one can still come. */
const unheard = Effect.fnUntraced(function* (s: Scene, h: Hands, said: Event) {
  const [logged, rows] = [s.logs.length, yield* h.rows];
  yield* h.report(said);
  expect(yield* h.silent("receipts"), JSON.stringify(said)).toBe(true);
  expect(yield* h.rows, JSON.stringify(said)).toEqual(rows);
  expect(s.logs.slice(logged), JSON.stringify(said)).toEqual([]);
});
// Plants (R2): take a report when the host has no answer.
it.effect.each([
  { name: "moved", data: {} },
  { name: "refused", data: { why: "busy" } },
  { name: "refused", data: { why: "a reason of next year" } },
])(
  "R2 a report by somebody else, before the host or the writer has any answer, ends nothing, and the true push is checked after it: $name $data",
  ({ name, data }) =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a"]);
        s.hears("wait");
        yield* h.submit(yield* s.verified(life, h.job, line));
        yield* h.next("publisher");
        yield* quiet;
        const request = (yield* s.inbox(life, h.steps.writer.name)).at(-1)!;
        yield* unheard(s, h, { name, data: { ...data, request } });
        s.hears(undefined);
        const said = yield* h.next("writer");
        expect(said).toMatchObject({ name: "pushed", data: { asker: { request } } });
        yield* h.report(said);
        const commit = said.data["commit"];
        expect(yield* h.next("receipts")).toEqual({ name: "pushed", data: { commit } });
        yield* quiet;
        expect(yield* h.silent("receipts")).toBe(true);
        expect((yield* h.rows).filter(({ _tag }) => _tag === "ended")).toMatchObject([
          { end: { _tag: "pushed", commit } },
        ]);
      }),
    ),
);

// Plants (R2): read the host's rows alone; compare the request and not the reason.
it.effect(
  "R2 what the writer said by itself is proven by its own saved event, and only in its own words",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a"]);
        yield* whole(h, yield* s.verified(life, h.job, line));
        const by = yield* s.commits(line[0]!.commit, ["b"]);
        const hand = yield* s.verified(life, h.job, [...line, ...by]);
        const all = [...line, ...(yield* s.commits(line[0]!.commit, ["c"]))];
        yield* h.submit(yield* s.verified(life, h.job, all));
        const asked = yield* h.next("publisher");
        // Somebody else's push gets there first, so the writer refuses this one without asking the host.
        yield* life.sendTo(h.job, "writer", "by-hand", {
          _tag: "push",
          data: { ...asked.data, turn: hand.edit.turn, commits: [by[0]!.commit] },
        });
        expect(yield* h.next("writer")).toMatchObject({ name: "pushed" });
        yield* h.send({ _tag: "push", data: asked.data });
        const said = yield* h.next("writer");
        expect(said).toMatchObject({ name: "refused", data: { why: "stale" } });
        const { request } = said.data;
        yield* unheard(s, h, { name: "refused", data: { request: request!, why: "denied" } });
        yield* unheard(s, h, { name: "moved", data: { request: request! } });
        yield* h.report(said);
        expect(yield* h.next("receipts")).toEqual({ name: "stuck", data: { why: "stale" } });
      }),
    ),
);

// Plant (R2): take a move only from the host's rows.
it.effect(
  "R2 a move that the host found before it saved a row of the request is told on all the same",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a", "b"]);
        s.takes(1);
        const first = yield* whole(h, yield* s.verified(life, h.job, line));
        expect(first.checked).toEqual({ name: "stuck", data: { why: "host" } });
        s.takes(9);
        yield* s.foreign(own + 1);
        const { said, checked } = yield* whole(h, yield* s.verified(life, h.job, line));
        expect(said.name).toBe("moved");
        const rows = yield* life.rows("os/branch-outcomes");
        const { request } = said.data;
        expect(rows.filter((row) => row["request"] === request).map(({ _tag }) => _tag)).toEqual([
          "answered",
        ]);
        expect(checked).toEqual({ name: "stuck", data: { why: "moved" } });
        // Only our own row of that end says so now, and it keeps the next one back all the same.
        yield* h.submit(yield* s.verified(life, h.job, line));
        expect(yield* h.next("publisher")).toEqual({ name: "stuck", data: { why: "moved" } });
      }),
    ),
);

// Plant (R2): let two pushes with the same words share one send.
it.effect("R2 the same edit again after a refusal is a push of its own, and is checked", () =>
  law((s) =>
    Effect.gen(function* () {
      const life = yield* s.life;
      const h = yield* hands(s, life, 1);
      const made = yield* s.verified(life, h.job, yield* s.commits(s.root, ["a"]));
      s.takes(0);
      const first = yield* whole(h, made);
      expect(first.checked).toEqual({ name: "stuck", data: { why: "host" } });
      s.takes(9);
      const again = yield* whole(h, made);
      expect(again.asked).toEqual(first.asked);
      const { commit } = again.said.data;
      expect(again.checked).toEqual({ name: "pushed", data: { commit } });
    }),
  ),
);

// Plant (P2): wait for a push that its writer set aside.
it.effect(
  "P2 a push whose request the writer set aside, as when its sender lost access before it was taken, holds no later one back",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const line = yield* s.commits(s.root, ["a", "b"]);
        s.hears("wait");
        const [h, request] = yield* living(s.life, (life) =>
          Effect.gen(function* () {
            const h = yield* hands(s, life, 1);
            yield* h.submit(yield* s.verified(life, h.job, line.slice(0, 1)));
            yield* h.next("publisher");
            yield* quiet;
            return [h, (yield* s.inbox(life, h.steps.writer.name)).at(-1)!] as const;
          }),
        );
        yield* s.setAside(request);
        yield* living(s.life, (life) =>
          Effect.gen(function* () {
            const now = yield* hands(s, life, 1, h);
            const newer = yield* s.verified(life, h.job, line);
            yield* now.submit(newer);
            expect(yield* now.next("publisher")).toMatchObject({
              name: "propose",
              data: { turn: newer.edit.turn, base: s.root },
            });
          }),
        );
      }),
    ),
);

// Plants (R2): log the words of the report; let a push go on after the branch was moved.
it.effect(
  "R2 a refusal that the records tell in another way ends nothing, and after a move nothing goes out until a person answers",
  () =>
    law((s) =>
      Effect.gen(function* () {
        const life = yield* s.life;
        const h = yield* hands(s, life, 1);
        const line = yield* s.commits(s.root, ["a"]);
        yield* h.submit(yield* s.verified(life, h.job, line));
        yield* h.next("publisher");
        const said = yield* h.next("writer");
        const { request } = receipt(said.data);
        yield* h.report({ name: "refused", data: { request, why: "PRIVATE words" } });
        yield* h.report({ name: "moved", data: { request } });
        expect(yield* h.silent("receipts")).toBe(true);
        expect(s.logs).toHaveLength(2);
        expect(s.logs.join()).not.toContain("PRIVATE");
        yield* h.report(said);
        expect(yield* h.next("receipts")).toMatchObject({ name: "pushed" });

        yield* s.foreign(own + 1);
        const all = [...line, ...(yield* s.commits(line[0]!.commit, ["b"]))];
        const next = yield* whole(h, yield* s.verified(life, h.job, all));
        expect(next.said.name).toBe("moved");
        expect(next.checked).toEqual({ name: "stuck", data: { why: "moved" } });
        yield* h.submit(yield* s.verified(life, h.job, all));
        expect(yield* h.next("publisher")).toEqual({ name: "stuck", data: { why: "moved" } });
        expect(yield* h.rows).toHaveLength(4);
      }),
    ),
);
