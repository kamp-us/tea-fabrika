// C1 to C11: the change request writer. The rules run through `step` on recording ports, so every publish and event is seen. C1 and C2's
// second law run the real program, bound as its host binds it, on one memory journal.
import { expect, it } from "@effect/vitest";
import { Journal, Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Layer, Result, Schema, Stream } from "effect";

import * as writer from "./changerequest.fab.ts";
import file from "./changerequest.fab.ts?raw";
import {
  args,
  BASE,
  between,
  changed,
  CHANGE,
  counts,
  faultsOf,
  goodCommits,
  id,
  malformed,
  moves,
  notBase64,
  pick,
  type Played,
  propose,
  recording,
  SEED,
  requestOn,
  spoiled,
  standing,
  Standing,
  started,
  writerOf,
} from "./changerequest.test-support.ts";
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

/** A host where no request has ended yet. C11 has one where some have. */
const none = writer.Outcome.of({ contract: writer.outcome, call: () => Effect.succeed(null) });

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
  const life = (messages: ReadonlyArray<Input>) =>
    Stream.fromIterable(messages).pipe(
      program(args),
      Stream.runCollect,
      Effect.provide(journal),
      Effect.provideService(writer.Publish, host),
      Effect.provideService(writer.Outcome, none),
      Effect.map((outputs) => outputs.at(-1)),
    );
  return { calls, host, life };
});

const J1 = { job: "J1", turn: "t1" };

// C1. Plant: import `@kalfa/codehost` in the pack file.
it.effect(
  "C1 scenario: the pack file imports only `@kalfa/program`; the declaration has the args, inputs, events, outputs and two needs the plans name, no caller may send `@published`, and the pack exports it; a missing or wrong host fails `service` before any publish",
  () =>
    Effect.gen(function* () {
      const imported = [...file.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*"([^"]+)"/gu)];
      expect(imported.map(([, name]) => name)).toEqual(["@kalfa/program"]);

      const description = yield* Effect.fromResult(Program.inspect(writer.declaration));
      expect(description.name).toBe("changerequest");
      expect(Object.keys(description.args).toSorted()).toEqual(["branch", "repository", "target"]);
      expect(
        Object.fromEntries(
          Object.entries(description.inputs).map(([name, input]) => [name, input.actions]),
        ),
      ).toEqual({ propose: ["propose"], push: ["push"], "@published": [] });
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

// C3. Plant: check only the first commit.
it.effect.prop(
  "C3 property: an edit that needs an executable bit or a symlink, at any place in any commit, is refused with no publish and nothing saved; the same request without it is published",
  {
    from: pick(Standing),
    count: between(1, 4),
    at: between(0, 3),
    last: Arbitrary.schema(Schema.Boolean),
    needs: pick(["executable", "symlink"] as const),
    inside: pick(["first", "last"] as const),
  },
  ({ from, count, at, last, needs, inside }) =>
    Effect.gen(function* () {
      const { send, writer: saved } = yield* standing(from);
      const good = goodCommits(count, "e");
      const bad = spoiled(good, last ? count - 1 : at % count, needs, inside);
      const refused = yield* send({
        _tag: "Asked",
        request: id("bad"),
        message: requestOn(saved(), J1, bad),
      });
      expect(refusedWith(refused)).toBe("mode");
      const taken = yield* send({
        _tag: "Asked",
        request: id("good"),
        message: requestOn(saved(), J1, good),
      });
      expect(taken.asks.length, "the same request without the bad edit").toBe(1);
    }),
  check(80, 400),
);

// C3, the declared inputs. Plants: let `push` carry an empty list of commits; let an edit name no path; drop the base64
// check; check a path by the key schema alone, which drops a blank one. Each turns it red.
it.prop(
  "C3 property: the declared inputs refuse a `push` with no commits, and, at any place in a `push` or a `propose`, an edit with no path, a blank path, bytes that are not base64, or a need of another kind; the same request without the fault is taken",
  {
    kind: pick(["propose", "push"] as const),
    count: between(1, 4),
    at: between(0, 3),
    base64: notBase64,
  },
  ({ kind, count, at, base64 }) => {
    const takes = (commits: ReadonlyArray<Schema.Json>) =>
      kind === "push"
        ? Schema.is(writer.declaration.inputs.push)({
            ...J1,
            parent: BASE,
            commits,
          })
        : Schema.is(writer.declaration.inputs.propose)({
            ...J1,
            base: BASE,
            title: "Brew tea",
            description: "",
            commits,
          });
    const good = goodCommits(count, "e");
    expect(takes(malformed(good, -1, "none")), "no fault").toBe(true);
    // A `propose` with no commits only opens the change request, so the schema takes it and C4 holds when it may.
    expect(takes([]), "no commits").toBe(kind === "propose");
    expect(takes(malformed(good, at % count, "none")), "no path").toBe(false);
    for (const wrong of [{ odd: base64 }, { "": "" }, { " ": "" }, { odd: { needs: "both" } }])
      expect(takes(malformed(good, at % count, wrong)), JSON.stringify(wrong)).toBe(false);
  },
  check(80, 400),
);

// C4. Plant: drop the `stale` check, and a push on an older head of ours reaches the host.
it.effect.prop(
  "C4 property: over any run, a request the writer's own state rules out (`exists`, `none`, `busy`, `stale`, `moved`, `empty`) is refused for a reason that is true, naming its asker and the head, with no publish and nothing saved; any other request is published once, as it was sent, and stays unsettled",
  { run: moves },
  ({ run }) =>
    Effect.gen(function* () {
      for (const one of yield* started().play(run)) {
        const { msg, model, before, after, asks, events } = one;
        if (msg._tag === "Answered") continue;
        const { request, message } = msg;
        const { job, turn } = message.data;
        const faults = faultsOf(model, message);
        if (faults.length === 0) {
          expect(asks).toEqual([{ args, id: request, change: before.change, message }]);
          expect(events).toEqual([]);
          expect(after.unsettled).toMatchObject({ job, turn, request });
        } else {
          const why = refusedWith(one);
          expect(faults).toContain(why);
          expect(events).toEqual([{ _tag: "refused", job, turn, request, why, head: before.head }]);
        }
      }
    }),
  check(200, 1000),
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

// C6. Plant: take the job and turn from the last patch set, not from the unsettled publish.
it.effect.prop(
  "C6 property: each confirmed publish gives one `pushed`, which holds that request's job, turn and id with the answer's change, commit, patch set and account, and adds that one patch set; `refused` and `moved` go to the asker too and never add one",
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
          expect(events).toEqual([{ _tag, repository: args.repository, ...asker, ...confirmed }]);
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

// C7. Plant: leave out `turn`.
it.prop(
  "C7 property: `isReceiptFor` is true for the exact receipt, whatever account pushed it, and false when any one of its seven fields differs",
  {
    receipt: Arbitrary.all({
      repository: words,
      change: between(1, 99),
      patchSet: between(1, 99),
      commit: words,
      job: words,
      request: pick(["d1", "d2"].map(id)),
      turn: words,
    }),
    account: words,
  },
  ({ receipt, account }) => {
    const event = { ...receipt, account };
    expect(writer.isReceiptFor(event, receipt)).toBe(true);
    for (const [field, other] of Object.entries(changed(receipt))) {
      expect(writer.isReceiptFor(event, { ...receipt, ...other }), field).toBe(false);
      expect(writer.isReceiptFor({ ...event, ...other }, receipt), field).toBe(false);
    }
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
      yield* send({
        _tag: "Asked",
        request: id("half"),
        message: requestOn(saved(), J1, goodCommits(count, "h")),
      });
      const half = yield* send({
        _tag: "Answered",
        request: id("half"),
        answer: { _tag: "refused", why, head: "landed" },
      });
      expect(half.after.head).toBe("landed");
      expect(half.after.change).toBe(from === "opened" ? CHANGE : null);

      const commits = goodCommits(from === "opened" ? Math.max(1, more) : more, "n");
      const on = (head: string) => requestOn({ ...saved(), head }, J1, commits);
      const stale = yield* send({ _tag: "Asked", request: id("old"), message: on(old) });
      expect(refusedWith(stale)).toBe("stale");
      const next = yield* send({ _tag: "Asked", request: id("next"), message: on("landed") });
      expect(next.events).toEqual([]);
      expect(next.asks.map((ask) => ask.message)).toEqual([on("landed")]);
    }),
  check(60, 300),
);

// C9. https://github.com/kamp-us/tea-fabrika/issues/3481#issuecomment-7473966737 gives the shape in prose, not as code:
// `propose(base, commits)`, each commit "a message and an edit (path to new bytes, or `"absent"`)". Bytes travel as base64 text, since the
// message is JSON. https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149 adds `push { commits }`.
// Neither names a title or a description, so both may be left out. No list here is given a type, since no caller needs one.
// Plants: the `{ path, content }[]` edit; an edit of base64 text alone, which knows no `"absent"`; a push that wants a non-empty list by
// its type; a title, and a description, that must be there.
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
              commits: [
                { message: "Swap the leaves", edit: { "src/tea.ts": "dGVh", "old.ts": "absent" } },
                { message: "Pour", edit: { "src/pour.ts": "cG91cg==" } },
              ],
            },
          },
          { id: id("d1") },
        ),
      ]);

      const apart = yield* lab;
      const edit = { "src/tea.ts": "dGVh", "old.ts": "absent" };
      const first = { message: "Swap the leaves", edit };
      const second = { message: "Pour", edit: { "src/pour.ts": "cG91cg==" } };
      const commits = [first, second];
      const data = { ...J1, base: BASE, title: "Brew tea", description: "", commits };
      yield* apart.life([Program.deliver({ _tag: "propose", data }, { id: id("d1") })]);

      const returned = yield* lab;
      const chosen = () => [first, second];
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
            change: CHANGE,
            patchSet: 1,
            commit: "c1",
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
              parent: "c1",
              commits: [
                { message: "Swap the leaves", edit: { "src/tea.ts": "dGVh", "old.ts": "absent" } },
                { message: "Pour", edit: { "src/pour.ts": "cG91cg==" } },
              ],
            },
          },
          { id: id("d2") },
        ),
      ]);
      const more = { ...J1, parent: "c1" };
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

// C10. Plant: rebuild the edit with a plain assignment, which drops `__proto__`.
it.effect.prop(
  "C10 property: every path of an edit reaches `Publish` with its own value, a path that is a special object key too",
  {
    path: pick(["__proto__", "constructor", "toString", "hasOwnProperty", "absent"]),
    file: pick(["dGVh", "", "absent"]),
  },
  ({ path, file }) =>
    Effect.gen(function* () {
      const { calls, life } = yield* lab;
      const edit = { "a.ts": "dGVh", [path]: file };
      const message = propose(J1, BASE, [{ message: "Swap", edit }]);
      yield* life([Program.deliver(message, { id: id("d1") })]);
      const sent = calls.flatMap((call) => call.message.data.commits);
      expect(sent.map((commit) => Object.entries(commit.edit))).toEqual([Object.entries(edit)]);
    }).pipe(Effect.scoped),
  check(20, 60),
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
        const on = fits ? settled : { ...settled, head: "elsewhere" };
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
        });
        const waits = { writer: before, kept: [] };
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
        expect(yield* writer.turn(host(null), args, late, msg)).toEqual(late);
        expect(take()).toEqual({ asks: [], events: [] });
      }
    }),
  check(200, 1000),
);
