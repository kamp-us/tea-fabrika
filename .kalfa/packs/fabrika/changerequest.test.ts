// C1 to C11, without C10: the change request writer. The rules run through `step` on recording ports, so every publish and event is seen. C1 and C2's
// second law run the real program, bound as its host binds it, on one memory journal.
import { expect, it } from "@effect/vitest";
import { Journal, Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Layer, Option, Result, Schema, Stream } from "effect";

import * as writer from "./changerequest.fab.ts";
import file from "./changerequest.fab.ts?raw";
import {
  args,
  BASE,
  between,
  changed,
  CHANGE,
  commitOf,
  counts,
  faultsOf,
  goodCommits,
  HOME,
  id,
  itself,
  moves,
  moving,
  partly,
  pick,
  play,
  type Played,
  propose,
  recording,
  SEED,
  requestOn,
  standing,
  Standing,
  started,
  writerOf,
} from "./changerequest.test-support.ts";
import { CommitId } from "./checks.ts";
import pack from "./package.json" with { type: "json" };

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const program = Result.getOrThrow(
  Program.bind(
    { declaration: writer.declaration, implementation: writer.implementation },
    { name: "/packs/fabrika/changerequest" },
  ),
);

type Call = typeof writer.publish.input.Type;
type Input = Stream.Success<Parameters<ReturnType<typeof program>>[0]>;

/** A message as the real program takes it. An answer needs the token of the publish it is for, so one never handed over has none. */
const inputOf = (msg: writer.Msg, tokens: ReadonlyMap<string, Call["token"]>) => {
  if (msg._tag === "Asked") return Program.deliver(msg.message, { id: msg.request });
  const { request, answer } = msg;
  const token = tokens.get(request);
  return token === undefined
    ? undefined
    : { _tag: "@published" as const, data: Tool.succeed(token, { request, answer }) };
};

/** A host that knows how these requests ended, and no other one. */
const outcomes = (known: ReadonlyMap<string, writer.Answer> = new Map()) =>
  writer.Outcome.of({
    contract: writer.outcome,
    call: ({ request }) => Effect.succeed(known.get(request) ?? null),
  });
const none = outcomes();
/** A host that says this of what others pushed. */
const outside = (found: writer.Found | null = null) =>
  writer.Outside.of({ contract: writer.outside, call: () => Effect.succeed(found) });

/** One memory journal, a recording host, and lives run on both. */
const lab = Effect.gen(function* () {
  const opened = yield* Journal.use((journal) => journal.open("changerequest")).pipe(
    Effect.provide(Journal.layerMemory),
  );
  const journal = Layer.succeed(Journal, Journal.of({ open: () => Effect.succeed(opened) }));
  const calls: Array<Call> = [];
  const host = writer.Publish.of({
    contract: writer.publish,
    call: (input) =>
      Effect.sync(() => {
        calls.push(input);
      }),
  });
  /** One life: its last outputs, after its messages. */
  const life = (messages: ReadonlyArray<Input>, known = none, found = outside()) =>
    Stream.fromIterable(messages).pipe(
      program(args),
      Stream.runCollect,
      Effect.provide(journal),
      Effect.provideService(writer.Publish, host),
      Effect.provideService(writer.Outcome, known),
      Effect.provideService(writer.Outside, found),
      Effect.map((outputs) => outputs.at(-1)),
    );
  return { calls, host, life };
});

const J1 = { job: "J1", turn: "t1" };

// C1. Plants: import `@kalfa/codehost` in the pack file; import `@kalfa/git/CommitId` in it.
it.effect(
  "C1 scenario: the pack file imports only `@kalfa/program` and the pack's own checks; the declaration has the args, inputs, events, outputs and three needs the plans name, no caller may send `@published`, `@wake` holds nothing, and the pack exports it; a missing or wrong host fails `service` before any publish",
  () =>
    Effect.gen(function* () {
      const imported = [...file.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*"([^"]+)"/gu)];
      expect(imported.map(([, name]) => name)).toEqual(["@kalfa/program", "./checks.ts"]);

      const description = yield* Effect.fromResult(Program.inspect(writer.declaration));
      expect(description.name).toBe("changerequest");
      expect(Object.keys(description.args).toSorted()).toEqual(["branch", "repository", "target"]);
      expect(
        Object.fromEntries(
          Object.entries(description.inputs).map(([name, input]) => [name, input.actions]),
        ),
      ).toEqual({ propose: ["propose"], push: ["push"], "@published": [], "@wake": [] });
      expect(Schema.is(writer.declaration.inputs["@wake"])({})).toBe(true);
      expect(Schema.is(writer.declaration.inputs["@wake"])({ sets: [] })).toBe(false);
      expect(Object.keys(description.events).toSorted()).toEqual(["moved", "pushed", "refused"]);
      expect(Object.keys(description.outputs).toSorted()).toEqual([
        "change",
        "head",
        "moved",
        "patchSets",
        "unsettled",
      ]);
      expect(description.needs.map((need) => [need.role, need.operation])).toEqual([
        ["codehost", "publish"],
        ["codehost", "outcome"],
        ["codehost", "outside"],
      ]);
      expect(pack.exports["./changerequest"]).toBe("./changerequest.fab.ts");

      const { calls, host } = yield* lab;
      const run = Stream.make(
        Program.deliver(propose(J1, BASE, goodCommits(1, "a")), { id: id("d1") }),
      ).pipe(
        program(args),
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
        Effect.provideService(writer.Outcome, none),
        Effect.provideService(writer.Outside, outside()),
      );
      for (const provider of [
        undefined,
        { ...host, contract: { ...host.contract } },
        { ...host, contract: { ...host.contract, input: Schema.Int } },
      ]) {
        const answer = yield* Effect.result(
          Effect.provide(
            run,
            Layer.succeed(Context.Service<writer.Publish, unknown>(writer.Publish.key), provider),
          ),
        );
        expect(Result.isFailure(answer) && answer.failure.reason).toBe("service");
        expect(calls).toEqual([]);
      }
      yield* run.pipe(Effect.provideService(writer.Publish, host));
      expect(calls.length, "the good host is asked once").toBe(1);
    }).pipe(Effect.scoped),
);

// C2. Plant: clear `patchSets` when the job changes.
it.effect.prop(
  "C2 property: over any run of messages the writer equals the model: one change, patch sets only added and each with its own job, `head` the last commit known on the branch, one publish in flight, and the move that stopped it",
  { run: moves },
  ({ run }) =>
    Effect.gen(function* () {
      const { play } = started();
      for (const { next, after } of yield* play(run)) expect(after).toEqual(writerOf(next));
    }),
  check(200, 1000),
);

// C2, the shell half. Plant: keep the writer in a variable of the module, not in the saved state.
it.effect.prop(
  "C2 property: the real program, stopped and started again between any two messages, shows the writer the model describes and hands its host each accepted request once, and an unanswered publish is handed over again with its own token",
  { run: moves },
  ({ run }) =>
    Effect.gen(function* () {
      const played = yield* started().play(run);
      const { calls, life } = yield* lab;
      const tokens = new Map<string, Call["token"]>();
      for (const { msg, model, next } of played) {
        const before = writerOf(model);
        const input = inputOf(msg, tokens);
        if (input === undefined) continue;
        const shown = yield* life([input]);
        const handed = calls.splice(0);
        const again = handed.filter((call) => call.id === before.unsettled?.request);
        expect(again.map((call) => call.token)).toEqual(
          before.unsettled === null ? [] : [tokens.get(before.unsettled.request)],
        );
        const first = handed.filter((call) => call.id !== before.unsettled?.request);
        expect(first).toMatchObject(
          msg._tag === "Asked" && faultsOf(model, msg.message).length === 0
            ? [{ args, id: msg.request, change: before.change, message: msg.message }]
            : [],
        );
        for (const call of first) tokens.set(call.id, call.token);
        // An answer that comes twice is dropped before the writer hears it, and then nothing new is shown.
        expect(shown ?? before).toEqual(writerOf(next));
      }
    }).pipe(Effect.scoped),
  check(40, 200),
);

/** The reason a request was refused with, by a writer that did nothing else. */
const refusedWith = ({ asks, events, before, after }: Played) => {
  expect(asks, "nothing reaches the host").toEqual([]);
  expect(after, "nothing is saved").toEqual(before);
  expect(events.map((event) => event._tag)).toEqual(["refused"]);
  const [event] = events;
  return event?._tag === "refused" ? event.why : undefined;
};

const whole = commitOf("e.1");
/** Texts that are nearly a full commit id, and an empty one. */
const malformed = [
  "",
  "e.1",
  "main",
  whole.slice(1),
  whole + "0",
  whole.padEnd(64, "0"),
  whole.replace("6", "g"),
  "A" + whole.slice(1),
  " " + whole,
  whole + "\n",
];

// C3, the declared inputs. Plants: let `push` carry an empty list of commits; let a commit be a message and an edit again, beside an id; let a
// commit be any text, or any text that is not empty.
it.prop(
  "C3 property: the declared inputs take commits by id alone, and take a `propose` that names none; they refuse a `push` with no commits and, at any place in a `push` or a `propose`, a commit that brings files, one that is no text or any text but a full commit id",
  {
    kind: pick(["propose", "push"] as const),
    count: between(1, 4),
    at: between(0, 3),
    text: Arbitrary.schema(Schema.String),
  },
  ({ kind, count, at, text }) => {
    const takes = (commits: ReadonlyArray<Schema.Json> | undefined) => {
      const named = { ...J1, ...(commits && { commits }) };
      return kind === "push"
        ? Schema.is(writer.declaration.inputs.push)({ ...named, parent: BASE })
        : Schema.is(writer.declaration.inputs.propose)({ ...named, base: BASE });
    };
    const good: ReadonlyArray<Schema.Json> = goodCommits(count, "e");
    expect(takes(good), "no fault").toBe(true);
    // A `propose` with no commits only opens the change request, on the commit the branch is at.
    expect(takes([]), "no commits").toBe(kind === "propose");
    // A prompt has no way to write a list, so it leaves the key out.
    expect(takes(undefined), "no key").toBe(kind === "propose");
    const edit = { "src/tea.ts": Buffer.from(text).toString("base64") };
    for (const wrong of [
      { message: "Swap the leaves", edit },
      { message: "Swap the leaves", edit: { "old.ts": "absent" } },
      { commit: whole, edit },
      edit,
      text,
      ...malformed,
      1,
      null,
    ])
      expect(takes(good.with(at % count, wrong)), JSON.stringify(wrong)).toBe(false);
  },
  check(80, 400),
);

const { inputs, events, outputs } = writer.declaration;
const who = { ...J1, request: "d1" };
const told = { repository: HOME, change: CHANGE, patchSet: 1, account: "fabrika-bot" };
const ways = { expected: whole, found: whole };
const answers = {
  "pushed commit": (commit: Schema.Json) => ({ _tag: "pushed", ...told, commit }),
  "refused head": (head: Schema.Json) => ({ _tag: "refused", why: "host", head }),
  "moved expected": (expected: Schema.Json) => ({ _tag: "moved", ...ways, expected, head: whole }),
  "moved found": (found: Schema.Json) => ({ _tag: "moved", ...ways, found, head: whole }),
  "moved head": (head: Schema.Json) => ({ _tag: "moved", ...ways, head }),
};
/** Each place of the program that holds a commit, with the value that has this one there. */
const places: Readonly<
  Record<string, readonly [Schema.Codec<unknown, unknown>, (commit: Schema.Json) => Schema.Json]>
> = {
  "propose base": [inputs.propose, (base) => ({ ...J1, base, commits: [whole] })],
  "propose commits": [inputs.propose, (one) => ({ ...J1, base: whole, commits: [whole, one] })],
  "push parent": [inputs.push, (parent) => ({ ...J1, parent, commits: [whole] })],
  "push commits": [inputs.push, (one) => ({ ...J1, parent: whole, commits: [whole, one] })],
  "event pushed commit": [events.pushed, (commit) => ({ ...told, asker: who, commit })],
  "event outside commit": [events.pushed, (commit) => ({ ...told, asker: null, commit })],
  "found commit": [
    writer.outside.answer,
    (commit) => ({ repository: HOME, change: 1, sets: [{ patchSet: 2, commit, account: null }] }),
  ],
  "event refused head": [events.refused, (head) => ({ ...who, why: "host", head })],
  "event moved expected": [events.moved, (expected) => ({ ...who, ...ways, expected })],
  "event moved found": [events.moved, (found) => ({ ...who, ...ways, found })],
  "output head": [outputs.head, (head) => head],
  "output patch set commit": [
    outputs.patchSets,
    (commit) => [{ ...who, patchSet: 1, commit, parent: whole }],
  ],
  "output patch set parent": [
    outputs.patchSets,
    (parent) => [{ ...who, patchSet: 1, commit: whole, parent }],
  ],
  "output unsettled parent": [outputs.unsettled, (parent) => ({ ...who, parent })],
  "output moved expected": [outputs.moved, (expected) => ({ ...who, ...ways, expected })],
  "output moved found": [outputs.moved, (found) => ({ ...who, ...ways, found })],
  ...Object.fromEntries(
    Object.entries(answers).flatMap(([name, answer]) => [
      ["outcome " + name, [writer.outcome.answer, answer]],
      [
        "@published " + name,
        [
          inputs["@published"],
          (commit: Schema.Json) => ({
            _tag: "tool_answer",
            token: { tool: "changerequest.publish", id: "00000000-0000-4000-8000-000000000000" },
            result: { _tag: "success", value: { request: "d1", answer: answer(commit) } },
          }),
        ],
      ],
    ]),
  ),
};
// C3, every place. Plants: let one of them take any text that is not empty; an own check of the same form without its end.
it.each(Object.entries(places))(
  "C3 vector: a commit anywhere in a request, an answer, an event or the saved writer is a full commit id (%s)",
  (_, [schema, holding]) => {
    const takes = Schema.is(schema);
    const reads = Schema.decodeUnknownOption(Schema.toCodecJson(schema));
    expect(reads(holding(whole))._tag, "no fault").toBe("Some");
    expect(takes(Option.getOrThrow(reads(holding(whole)))), "no fault").toBe(true);
    for (const wrong of [...malformed, 1, { commit: whole }, [whole]])
      expect(reads(holding(wrong))._tag, JSON.stringify(wrong)).toBe("None");
  },
);

// R, for the saved writer. Its outputs have the very fields of what it saves. Plants: ask for uppercase ids in `checks.ts`; take any text as a commit in the saved writer.
it("R vector: a writer saved before the checks moved to the pack reads back whole, and one bad commit in it is refused", () => {
  const id = "0123456789abcdef0123456789abcdef01234567";
  const saved = (commit: string) => [
    `{"change":7,"head":"${id}","patchSets":[{"patchSet":1,"commit":"${commit}","parent":"${id}","job":"J1","turn":"t1","request":"d1"}],"unsettled":{"job":"J1","turn":"t2","request":"d2","parent":"${id}"},"moved":null}`,
    `{"change":7,"head":"${id}","patchSets":[],"unsettled":null,"moved":{"job":"J1","turn":"t2","request":"d2","expected":"${id}","found":"${commit}"}}`,
    `{"change":7,"head":"${commit}","patchSets":[],"unsettled":null,"moved":null}`,
  ];
  const row = Schema.fromJsonString(Schema.Struct(outputs));
  for (const text of saved(id))
    expect(Schema.encodeSync(row)(Schema.decodeUnknownSync(row)(text))).toBe(text);
  for (const wrong of ["", id.slice(1), id + "0", id.toUpperCase()])
    for (const text of saved(wrong))
      expect(Schema.decodeUnknownOption(row)(text)._tag, text).toBe("None");
});

// C4. Plants: drop the `stale` check, and a push on an older head of ours reaches the host; refuse a `propose` that names no commits, which only
// the host can judge; let a change from a branch to itself reach the host; call a branch and a target that were both left out the same one.
it.effect.prop(
  "C4 property: over any run, a request the writer's own state rules out (`exists`, `none`, `busy`, `stale`, `moved`), or its own args do (`target`), is refused for a reason that is true, naming its asker and the head, with no publish and nothing saved; any other request is published once, as it was sent, and stays unsettled",
  { run: moves },
  ({ run }) =>
    Effect.gen(function* () {
      for (const on of [args, itself, ...partly])
        for (const one of yield* started(on).play(run)) {
          const { msg, model, before, after, asks, events } = one;
          if (msg._tag === "Answered") continue;
          const { request, message } = msg;
          const { job, turn } = message.data;
          const faults = faultsOf(model, message, on);
          if (faults.length === 0) {
            expect(asks).toStrictEqual([{ args: on, id: request, change: before.change, message }]);
            expect(events).toEqual([]);
            expect(after.unsettled).toMatchObject({ job, turn, request });
          } else {
            const why = refusedWith(one);
            expect(faults).toContain(why);
            expect(events).toEqual([
              { _tag: "refused", job, turn, request, why, head: before.head },
            ]);
          }
        }
    }),
  check(200, 1000),
);

// N1. https://github.com/kamp-us/tea-fabrika/issues/3833. Plant: give an argument that was left out a value of the program's own.
it.effect.each([args, ...partly].map((on) => [Object.keys(on).join(" and ") || "nothing", on]))(
  "N1 scenario: the real program starts with %s given, and hands its host exactly that",
  ([, on]) =>
    Effect.gen(function* () {
      const { calls, host } = yield* lab;
      yield* Stream.make(
        Program.deliver(propose(J1, BASE, goodCommits(1, "a")), { id: id("d1") }),
      ).pipe(
        // SAFETY: a program's arguments that may be left out are typed as if they were always there.
        program(on as Required<writer.Args>),
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
        Effect.provideService(writer.Publish, host),
        Effect.provideService(writer.Outcome, none),
        Effect.provideService(writer.Outside, outside()),
      );
      expect(calls.map((call) => call.args)).toStrictEqual([on]);
    }).pipe(Effect.scoped),
);

// C5. Plant: ask only whether something is unsettled, and the answer to an earlier request settles the one that waits.
it.effect.prop(
  "C5 property: only the answer to the unsettled request counts, and it counts once: an answer to an earlier request, to one never asked, or the same answer again saves nothing and tells nobody",
  { run: moves },
  ({ run }) =>
    Effect.gen(function* () {
      const { play, send } = started();
      const ignored = ({ before, after, asks, events }: Played) => {
        expect(after).toEqual(before);
        expect([asks, events]).toEqual([[], []]);
      };
      for (const move of run)
        for (const one of yield* play([move])) {
          if (one.msg._tag === "Asked") continue;
          if (counts(one)) {
            expect(one.after.unsettled).toBeNull();
            expect(one.events.length).toBe(1);
            ignored(yield* send(one.msg));
          } else ignored(one);
        }
    }),
  check(200, 1000),
);

// C6. Plants: take the job and turn from the last patch set, not from the unsettled publish; take the repository from the args.
it.effect.prop(
  "C6 property: each confirmed publish gives one `pushed`, which holds that request's job, turn and id with the answer's repository, change, commit, patch set and account, and adds that one patch set; `refused` and `moved` go to the asker too and never add one",
  { run: moves },
  ({ run }) =>
    Effect.gen(function* () {
      for (const one of yield* started().play(run)) {
        const { msg, model, before, after, events } = one;
        const pushed = events.filter((event) => event._tag === "pushed");
        if (msg._tag === "Asked" || !counts(one) || msg.answer._tag !== "pushed") {
          expect(pushed).toEqual([]);
          expect(after.patchSets).toEqual(before.patchSets);
        }
        if (msg._tag === "Asked" || !counts(one)) continue;
        const { request, answer } = msg;
        const { job, turn } = model.waiting!.message.data;
        const asker = { job, turn, request };
        if (answer._tag === "pushed") {
          const { _tag, ...confirmed } = answer;
          expect(events).toEqual([{ _tag, asker, ...confirmed }]);
          expect(after.patchSets.length).toBe(before.patchSets.length + 1);
          expect(after.patchSets.at(-1)).toMatchObject({
            ...asker,
            patchSet: answer.patchSet,
            commit: answer.commit,
          });
        } else if (answer._tag === "refused")
          expect(events).toEqual([
            { _tag: "refused", ...asker, why: answer.why, head: answer.head ?? before.head },
          ]);
        else {
          const { expected, found } = answer;
          expect(events).toEqual([{ _tag: "moved", ...asker, expected, found }]);
        }
      }
    }),
  check(200, 1000),
);

const words = Arbitrary.schema(Program.NonBlankString);

const receipts = Arbitrary.all({
  repository: words,
  change: between(1, 99),
  patchSet: between(1, 99),
  commit: Arbitrary.schema(CommitId),
  job: words,
  request: pick(["d1", "d2"].map(id)),
  turn: words,
});
const accounts = Arbitrary.schema(Schema.NullOr(Program.NonBlankString));
/** The event that a receipt is read from. */
const eventOf = (
  { repository, change, patchSet, commit, ...asker }: writer.PushReceipt,
  account: string | null,
) => ({ repository, change, patchSet, commit, asker, account });

// C7. Plant: leave out `turn`.
it.prop(
  "C7 property: `isReceiptFor` is true for the exact receipt, whatever account pushed it, and false when any one of its seven fields differs",
  { receipt: receipts, account: accounts },
  ({ receipt, account }) => {
    const event = eventOf(receipt, account);
    expect(writer.isReceiptFor(event, receipt)).toBe(true);
    for (const [field, other] of Object.entries(changed(receipt))) {
      expect(writer.isReceiptFor(event, { ...receipt, ...other }), field).toBe(false);
      expect(writer.isReceiptFor(eventOf({ ...receipt, ...other }, account), receipt), field).toBe(
        false,
      );
    }
  },
  check(50, 300),
);

// O3. https://github.com/kamp-us/tea-fabrika/issues/3838: a patch set that nobody here asked for proves nothing about any request.
// Plant: compare without `asker`.
it.prop(
  "O3 property: a `pushed` event with no asker is a real event of this program, and the receipt for no request, also for one on the same patch set and commit; an asker is whole or null",
  { receipt: receipts, account: accounts },
  ({ receipt, account }) => {
    const { pushed } = writer.declaration.events;
    const own = eventOf(receipt, account);
    const outside = { ...own, asker: null };
    expect([own, outside].map((event) => Schema.is(pushed)(event))).toEqual([true, true]);
    expect(writer.isReceiptFor(outside, receipt)).toBe(false);
    for (const other of Object.values(changed(receipt)))
      expect(writer.isReceiptFor(outside, { ...receipt, ...other })).toBe(false);
    const { turn: _turn, ...half } = own.asker;
    expect(Schema.is(pushed)({ ...own, asker: half })).toBe(false);
  },
  check(50, 300),
);

// C8. Plant: keep the old `head` after a refusal. Second plant: take a `propose` only while `head` is null.
it.effect.prop(
  "C8 property: a publish refused after part of it landed moves `head` to the commit it names; the next request on that commit is published, and one on the old commit is `stale`; before the change request exists that request is a `propose`, which may then carry no commits",
  {
    from: pick(Standing),
    count: between(1, 3),
    more: between(0, 2),
    why: pick(["denied", "host", "exists"] as const),
  },
  ({ from, count, more, why }) =>
    Effect.gen(function* () {
      const { send, writer: saved } = yield* standing(from);
      const old = saved().head ?? BASE;
      const landed = commitOf("landed");
      yield* send({
        _tag: "Asked",
        request: id("half"),
        message: requestOn(saved(), J1, goodCommits(count, "h")),
      });
      const half = yield* send({
        _tag: "Answered",
        request: id("half"),
        answer: { _tag: "refused", why, head: landed },
      });
      expect(half.after.head).toBe(landed);
      expect(half.after.change).toBe(from === "opened" ? CHANGE : null);

      const commits = goodCommits(from === "opened" ? Math.max(1, more) : more, "n");
      const on = (head: string) => requestOn({ ...saved(), head }, J1, commits);
      const stale = yield* send({ _tag: "Asked", request: id("old"), message: on(old) });
      expect(refusedWith(stale)).toBe("stale");
      const next = yield* send({ _tag: "Asked", request: id("next"), message: on(landed) });
      expect(next.events).toEqual([]);
      expect(next.asks.map((ask) => ask.message)).toEqual([on(landed)]);
    }),
  check(60, 300),
);

// C12. That the host answers `stale` to both kinds of first `propose` is what the laws of `Publications` and `Changes` hold.
// Plant: say that it builds on an older commit of the branch, which is false while there is no branch.
it.effect.prop(
  "C12 property: a first `propose` on a base that is not the edit's parent, there or not, and a `push` on an older head all say one line in the room, and it is true of each",
  { base: Arbitrary.schema(CommitId), count: between(1, 3), later: between(1, 3) },
  ({ base, count, later }) =>
    Effect.gen(function* () {
      const said = (played: Played) =>
        played.events.map(({ _tag: name, ...data }) =>
          Program.wordsFrom(writer.declaration, { name, data }),
        );
      const line = [
        {
          _tag: "step",
          result: "failed",
          text: "failed to publish: it does not build on the commit it should",
        },
      ];
      const commits = goodCommits(count, "f");
      for (const on of [base, commitOf("a commit of main")]) {
        const { send, writer: saved } = yield* standing("fresh");
        expect(saved().head).toBeNull();
        const first = yield* send({
          _tag: "Asked",
          request: id("first"),
          message: propose(J1, on, commits),
        });
        expect(first.asks).toHaveLength(1);
        const answer = { _tag: "refused", why: "stale", head: null } as const;
        expect(said(yield* send({ _tag: "Answered", request: id("first"), answer }))).toEqual(line);
      }
      const { send, writer: saved } = yield* standing("opened");
      const old = saved().head!;
      for (let n = 0; n < later; n++) {
        const request = id("push" + n);
        const message = requestOn(saved(), J1, goodCommits(1, "p" + n));
        yield* send({ _tag: "Asked", request, message });
        const answer = {
          _tag: "pushed",
          repository: HOME,
          change: CHANGE,
          patchSet: n + 2,
          commit: commitOf("head" + n),
          account: "bot",
        } as const;
        yield* send({ _tag: "Answered", request, answer });
      }
      const late = yield* send({
        _tag: "Asked",
        request: id("late"),
        message: requestOn({ ...saved(), head: old }, J1, commits),
      });
      expect(late.asks).toEqual([]);
      expect(said(late)).toEqual(line);
    }),
  check(20, 100),
);

// C9. https://github.com/kamp-us/tea-fabrika/issues/3481#issuecomment-7473966737 gives the shape in prose, not as code:
// `propose(base, commits)`. https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149 adds `push { commits }`, and
// https://github.com/kamp-us/tea-fabrika/issues/4446#issuecomment-7975542938 makes each commit the id of an accepted one.
// Neither names a title or a description, so both may be left out. No list here is given a type, since no caller needs one.
// Plants: a push that wants a non-empty list by its type; a title, and a description, that must be there.
const [a1, a2, c1] = [commitOf("a1"), commitOf("a2"), commitOf("c1")];
it.effect(
  "C9 scenario: the request the decision describes, written inline, from lists made first or from lists a function returned, with a title and a description or without, is taken and reaches `Publish` as it was sent",
  () =>
    Effect.gen(function* () {
      const inline = yield* lab;
      yield* inline.life([
        Program.deliver(
          {
            _tag: "propose",
            data: {
              ...J1,
              base: BASE,
              title: "Brew tea",
              description: "",
              commits: [a1, a2],
            },
          },
          { id: id("d1") },
        ),
      ]);

      const apart = yield* lab;
      const commits = [a1, a2];
      const data = { ...J1, base: BASE, title: "Brew tea", description: "", commits };
      yield* apart.life([Program.deliver({ _tag: "propose", data }, { id: id("d1") })]);

      const returned = yield* lab;
      const chosen = () => [a1, a2];
      const decided = { ...J1, base: BASE, commits: chosen() };
      yield* returned.life([Program.deliver({ _tag: "propose", data: decided }, { id: id("d1") })]);

      for (const [{ calls, life }, sent] of [
        [inline, data],
        [apart, data],
        [returned, decided],
      ] as const) {
        const handed = calls.splice(0);
        expect(handed.map(({ message }) => message)).toStrictEqual([
          { _tag: "propose", data: sent },
        ]);
        const settled = {
          request: id("d1"),
          answer: {
            _tag: "pushed",
            repository: HOME,
            change: CHANGE,
            patchSet: 1,
            commit: c1,
            account: "fabrika-bot",
          },
        } as const;
        yield* life(
          handed.map(({ token }) => ({ _tag: "@published", data: Tool.succeed(token, settled) })),
        );
        // A wake hands an unanswered publish over again, and this one is answered now.
        calls.splice(0);
      }

      yield* inline.life([
        Program.deliver(
          {
            _tag: "push",
            data: {
              ...J1,
              parent: c1,
              commits: [a1, a2],
            },
          },
          { id: id("d2") },
        ),
      ]);
      const more = { ...J1, parent: c1 };
      yield* apart.life([
        Program.deliver({ _tag: "push", data: { ...more, commits } }, { id: id("d2") }),
      ]);
      yield* returned.life([
        Program.deliver({ _tag: "push", data: { ...more, commits: chosen() } }, { id: id("d2") }),
      ]);
      for (const { calls } of [inline, apart, returned])
        expect(calls.map(({ message }) => message)).toStrictEqual([
          { _tag: "push", data: { ...more, commits } },
        ]);
    }).pipe(Effect.scoped),
);

// C11. https://github.com/kamp-us/tea-fabrika/issues/4057: an asker that lost access cannot be given its answer, and the next one goes on.
// Plants: emit the first request's event at once; forget it; settle without asking the host.
it.effect.prop(
  "C11 property: a request that waits is settled by the next one when the host says how it ended; the next is judged as if the answer had come first and is told nothing of it, and the answer itself, when it comes, tells its own asker once and changes nothing",
  {
    run: moves,
    asker: pick([J1, { job: "J9", turn: "t9" }]),
    fits: Arbitrary.schema(Schema.Boolean),
  },
  ({ run, asker, fits }) =>
    Effect.gen(function* () {
      const played = yield* started().play(run);
      for (const one of played) {
        const { msg, before } = one;
        if (msg._tag !== "Answered" || !counts(one)) continue;
        const { request, answer } = msg;
        const settled = one.after;
        const on = fits ? settled : { ...settled, head: commitOf("elsewhere") };
        const next = {
          _tag: "Asked",
          request: id("next"),
          message: requestOn(on, asker, goodCommits(1, "n")),
        } as const;
        const wanted = recording();
        const after = yield* writer.step(wanted.ports, args, settled, next);

        const { ports, take } = recording();
        const asked: Array<string> = [];
        const host = (known: typeof answer | null) => ({
          ...ports,
          outcome: (of: typeof request) =>
            Effect.sync(() => {
              asked.push(of);
              return known;
            }),
          found: () => Effect.succeed(null),
        });
        const waits = { ...writer.starting, writer: before };
        // Nobody can say yet how it ended, so the next one is refused and nothing is lost.
        const still = yield* writer.turn(host(null), args, waits, next);
        expect(still).toEqual(waits);
        expect(take().events).toMatchObject([{ _tag: "refused", ...asker, request: "next" }]);

        const taken = yield* writer.turn(host(answer), args, waits, next);
        expect(asked).toEqual([request, request]);
        expect(taken.writer).toEqual(after);
        expect(take()).toEqual(wanted.take());

        const late = yield* writer.turn(host(null), args, taken, msg);
        expect(late.writer).toEqual(after);
        expect(take()).toEqual({ asks: [], events: one.events });
        const again = yield* writer.turn(host(null), args, late, msg);
        expect(again).toEqual(late);
        expect(take()).toEqual({ asks: [], events: [] });
      }
    }),
  check(200, 1000),
);

// O2. https://github.com/kamp-us/tea-fabrika/issues/3838. Plants: tell what the host found without a look at the last place told; save no
// place; go back to no place at a wake with no news; let a wake settle a request; name the repository of the args.
it.effect.prop(
  "O2 property: over any run of requests and wakes, also wakes with no news and a host that names older sets again, the writer tells exactly the sets past the last one told, once and in order, and a wake leaves everything else as it was",
  { run: moving, on: pick([args, ...partly]) },
  ({ run, on }) =>
    Effect.gen(function* () {
      const { ports, take } = recording();
      let state = writer.starting;
      for (const { msg, known, found, events } of play(run)) {
        const before = state;
        let asked = 0;
        state = yield* writer.turn(
          {
            ...ports,
            outcome: (request) => Effect.succeed(known.get(request) ?? null),
            found: () =>
              Effect.sync(() => {
                asked++;
                return found;
              }),
          },
          on,
          state,
          msg,
        );
        expect(take().events).toEqual(events);
        // Only a wake asks what others pushed, so nothing else waits for that answer.
        expect(asked).toBe(msg._tag === "Woken" ? 1 : 0);
        if (msg._tag !== "Woken") continue;
        const { told, ...rest } = state;
        expect({ ...rest, told: before.told }).toEqual(before);
        if (!events.length) expect(told).toBe(before.told);
      }
    }),
  check(200, 1000),
);

// O2, the shell half. What each step saves is read in the app's `ChangeWriter.test.ts`, which has a ledger. Plant: let a wake settle a request.
it.effect.prop(
  "O2 property: the real program, stopped and started again between any two messages, asks its host once at each wake, and shows the writer as it was after one",
  { run: moving },
  ({ run }) =>
    Effect.gen(function* () {
      const { calls, life } = yield* lab;
      const tokens = new Map<string, Call["token"]>();
      let shown: unknown = writer.empty;
      for (const { msg, known, found } of play(run)) {
        let asked = 0;
        const asks = writer.Outside.of({
          contract: writer.outside,
          call: () =>
            Effect.sync(() => {
              asked++;
              return found;
            }),
        });
        const input =
          msg._tag === "Woken" ? { _tag: "@wake" as const, data: {} } : inputOf(msg, tokens);
        const outputs = yield* life([input!], outcomes(known), asks);
        if (msg._tag === "Woken") expect(outputs ?? shown).toEqual(shown);
        expect(asked).toBe(msg._tag === "Woken" ? 1 : 0);
        shown = outputs ?? shown;
        for (const call of calls.splice(0)) tokens.set(call.id, call.token);
      }
    }).pipe(Effect.scoped),
  check(40, 200),
);

/** What the room reads of the one event a message gave. */
const lastTold = ({ events }: Played) => {
  const [event, ...more] = events;
  expect(more).toEqual([]);
  if (event === undefined) return undefined;
  const { _tag, ...data } = event;
  return Program.wordsFrom(writer.declaration, { name: _tag, data });
};

const hash = Arbitrary.schema(CommitId);

// P6 and P7. https://github.com/kamp-us/tea-fabrika/issues/4307: only a branch that held a commit of this writer can lose one.
// Plants: save each move, and the right base is refused; save none, and P7 is red; say "someone else moved the branch" of a base typed wrong.
it.effect.prop(
  "P6 and P7 property: on a branch where this writer has no commit, each wrong base is told with the commit found and the right one is published; once it has one there, a move stops it and every later request is refused",
  {
    from: pick(Standing),
    wrong: Arbitrary.array(hash, { minLength: 1, maxLength: 3 }),
    right: hash,
  },
  ({ from, wrong, right }) =>
    Effect.gen(function* () {
      const { send, writer: saved } = yield* standing(from);
      const { head } = saved();
      for (const [n, base] of wrong.entries()) {
        const request = id("wrong" + n);
        // A writer that holds a commit refuses any other base by itself, so its request names its own.
        const message =
          head === null ? propose(J1, base) : requestOn(saved(), J1, goodCommits(1, "w" + n));
        const asked = yield* send({ _tag: "Asked", request, message });
        if (head !== null && n > 0) {
          expect(refusedWith(asked)).toBe("moved");
          continue;
        }
        expect(asked.asks.map((ask) => ask.message)).toStrictEqual([message]);
        const expected = head ?? base;
        const answered = yield* send({
          _tag: "Answered",
          request,
          answer: { _tag: "moved", expected, found: right, head },
        });
        expect(answered.events).toEqual([
          { _tag: "moved", ...J1, request, expected, found: right },
        ]);
        expect(lastTold(answered)).toEqual({
          _tag: "step",
          result: "failed",
          text: `failed to publish: the branch is at ${right.slice(0, 7)}, not at ${expected.slice(0, 7)}`,
        });
      }
      const message = head === null ? propose(J1, right) : requestOn(saved(), J1, [commitOf("r")]);
      const last = yield* send({ _tag: "Asked", request: id("right"), message });
      if (head === null) expect(last.asks.map((ask) => ask.message)).toStrictEqual([message]);
      else expect(refusedWith(last)).toBe("moved");
    }),
  check(60, 300),
);
