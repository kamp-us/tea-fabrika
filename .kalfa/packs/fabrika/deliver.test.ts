import { expect, it } from "@effect/vitest";
import { Journal, Program, Tool } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema, Stream } from "effect";

import * as deliver from "./deliver.fab.ts";

it.effect(
  "D6 type: the settled inputs and events, a withdrawal names an account or null, and a failure one of two reasons",
  () =>
    Effect.gen(function* () {
      const told = yield* Effect.fromResult(Program.inspect(deliver.declaration));
      expect(told.name).toBe("deliver");
      expect(Object.keys(told.inputs).sort()).toEqual(["@followed", "observe", "ready"]);
      expect(told.inputs["@followed"]?.actions).toEqual([]);
      for (const input of ["ready", "observe"])
        expect(told.inputs[input]).toMatchObject({
          fields: { commit: { type: "commit" } },
          actions: [input],
        });
      expect(
        Object.fromEntries(
          Object.entries(told.events).map(([name, { fields }]) => [
            name,
            Object.keys(fields ?? {}),
          ]),
        ),
      ).toEqual({
        landed: ["commit"],
        failed: ["why"],
        replaced: ["commit"],
        withdrawn: ["account"],
      });
      expect(told.needs.map(({ operation }) => operation)).toEqual(["follow"]);
      const { withdrawn } = deliver.declaration.events;
      for (const [account, valid] of [
        ["noor", true],
        [null, true],
        ["", false],
        [undefined, false],
      ] as const)
        expect(Schema.is(withdrawn)({ account }), String(account)).toBe(valid);
      const { failed } = deliver.declaration.events;
      for (const [why, valid] of [
        ["conflict", true],
        ["checks", true],
        ["the queue refused it", false],
        ["", false],
        [undefined, false],
      ] as const)
        expect(Schema.is(failed)({ why }), String(why)).toBe(valid);
    }),
);

type Look = deliver.Look;
type Question = deliver.Question;
const commitOf = (n: number) => n.toString(16).padStart(40, "0");
/** Each kind of look, and two of a kind that differ. */
const looks = (commit: string): readonly Look[] => [
  { _tag: "waiting", missing: [], more: 0 },
  { _tag: "waiting", missing: [{ _tag: "review", paths: [".github/**"], person: true }], more: 0 },
  { _tag: "waiting", missing: [{ _tag: "checks", names: ["ci"] }, { _tag: "merge" }], more: 2 },
  { _tag: "waiting", missing: [{ _tag: "other", commit: commitOf(99), merged: true }], more: 0 },
  { _tag: "queued", commit, missing: [] },
  { _tag: "queued", commit, missing: [{ _tag: "proof" }] },
];
/** Each way a delivery is over, with the event it leaves, if any. */
const ends = (
  commit: string,
  account: string | null,
  patchSet = 1,
): readonly (readonly [Look, unknown])[] => [
  [{ _tag: "landed", commit }, ["landed", { commit }]],
  [{ _tag: "replaced", commit, change: 1, patchSet }, ["replaced", { commit }]],
  [{ _tag: "withdrawn", account }, ["withdrawn", { account }]],
  [{ _tag: "failed", why: "conflict" }, ["failed", { why: "conflict" }]],
  [{ _tag: "failed", why: "checks" }, ["failed", { why: "checks" }]],
  // The builder's own push said so itself.
  [{ _tag: "own", commit }, undefined],
];
const upTo = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const overs = ["landed", "replaced", "withdrawn", "conflict", "checks", "own"] as const;
const kinds = ["ready", "observe", "look", ...overs, "another commit", "another request"] as const;
/** A move of each kind comes at least once in every run, after a first request. */
const moves = Schema.Struct({
  kind: Schema.Literals(["look", ...kinds]),
  which: upTo(9),
  look: upTo(5),
  commit: upTo(2),
});
const draws = {
  first: Arbitrary.schema(moves),
  rest: Arbitrary.array(Arbitrary.schema(moves), { minLength: 10, maxLength: 30 }),
};
const settings = { arbitrary: { seed: 3840, runs: runsFor({ fast: 30, full: 200 }) } };

// Plants: tell each replacement, or only a new commit; ask again with nothing seen; leave one end out of `isOver`; tell a request that is over again; tell `own`; take an answer that names another commit; keep only the newest request.
it.effect.prop(
  "D6 each look is kept and asked about again, each end leaves once for each request, but a patch set that took the place of several commits only once, our own push leaves nothing, and an answer for another commit or request changes nothing",
  draws,
  ({ first, rest }) =>
    Effect.gen(function* () {
      const did: unknown[] = [];
      const note = (what: string) => (body: unknown) =>
        Effect.sync(() => {
          did.push([what, body]);
        });
      const ports = {
        follow: note("follow"),
        landed: note("landed"),
        replaced: note("replaced"),
        withdrawn: note("withdrawn"),
        failed: note("failed"),
      };
      const isOver = ({ seen }: Question) => !!seen && !["waiting", "queued"].includes(seen._tag);
      /** Each request by its id: what was asked, and what it was last told. */
      const model = new Map<Question["id"], Question>();
      let state: deliver.Held = { requests: [], told: null };
      /** The patch set of the replacement that was told last. */
      let told: number | null = null;
      let quiet = 0;
      // Each end meets a request that is still followed.
      const each = kinds.flatMap((kind) => [
        { ...first, kind: "ready", which: 0 } as const,
        { ...first, kind, which: 0 },
      ]);
      // The same patch set twice, and then its commit put back as another one.
      const again = [4, 4, 5].flatMap((patchSet) => [
        { ...first, kind: "ready", which: 0 } as const,
        { ...first, kind: "replaced", which: 0, patchSet } as const,
      ]);
      const inOrder = [first, ...each, ...again, ...rest];
      const left = new Set<string>();
      for (const [n, move] of inOrder.entries()) {
        const { kind, which, look: drawn, commit: c } = move;
        const patchSet: number = "patchSet" in move ? Number(move.patchSet) : 1 + c;
        const id = Program.DeliveryId.make("m" + n);
        // A request that is over is answered too, as a runner that starts again may do.
        const all = [...model.values()].toReversed();
        const of = all[which % Math.max(1, all.length)];
        if (kind === "ready" || kind === "observe" || !of) {
          const _tag = kind === "observe" ? kind : "ready";
          const message = { _tag, data: { commit: commitOf(c) } } as const;
          state = yield* deliver.step(ports, state, { _tag: "Asked", id, message });
          model.set(id, { id, message, seen: null });
          expect(did.splice(0), kind).toEqual([["follow", { id, message, seen: null }]]);
        } else {
          const { commit } = of.message.data;
          const wrong = kind.startsWith("another");
          const over = ends(commitOf(50), n % 2 ? "noor" : null, patchSet);
          const end = over[wrong ? drawn : overs.findIndex((one) => one === kind)];
          const look = kind === "look" ? looks(commit)[drawn]! : end![0];
          const before = state;
          state = yield* deliver.step(ports, state, {
            _tag: "Answered",
            id: kind === "another request" ? id : of.id,
            commit: kind === "another commit" ? commitOf(90) : commit,
            look,
          });
          if (isOver(of) || kind === "another request") {
            expect(did.splice(0), kind).toEqual([]);
            expect(state).toEqual(before);
            continue;
          }
          const next = wrong ? of : { ...of, seen: look };
          model.set(of.id, next);
          const isQuiet = next.seen?._tag === "replaced" && told === patchSet;
          if (isQuiet) quiet++;
          if (next.seen?._tag === "replaced") told = patchSet;
          const leaves = isQuiet ? undefined : isOver(next) ? end![1] : ["follow", next];
          expect(did.splice(0), kind).toEqual(leaves ? [leaves] : []);
          if (isOver(next)) left.add(kind);
        }
        const live = [...model.values()].filter((one) => !isOver(one));
        expect(state.requests.filter((one) => !isOver(one))).toEqual(live);
        // One that ended without a word keeps its own end too.
        expect(state.requests.at(-1)).toEqual([...model.values()].at(-1));
      }
      expect([...left].sort()).toEqual([...overs].sort());
      expect(quiet).toBeGreaterThan(0);
    }),
  settings,
);

// Plants: show the first request, or the last one also when it is over; leave `seen` out of the question.
it.effect.prop(
  "D6 the program shows the last commit that it still follows and its look, else the last of all, and hands each answer's look back with the next question",
  {
    drawn: Arbitrary.array(Arbitrary.schema(upTo(5)), { minLength: 1, maxLength: 6 }),
    end: Arbitrary.schema(upTo(5)),
    /** Whether an earlier commit is still followed all the time. */
    beside: Arbitrary.schema(Schema.Boolean),
  },
  ({ drawn, end, beside }) =>
    Effect.gen(function* () {
      const program = yield* Effect.fromResult(
        Program.bind(
          { declaration: deliver.declaration, implementation: deliver.implementation },
          { name: "/packs/fabrika/deliver" },
        ),
      );
      const calls: Parameters<deliver.Follow["Service"]["call"]>[0][] = [];
      const commit = commitOf(1);
      const message = { _tag: "ready", data: { commit } } as const;
      const told = [...drawn.map((at) => looks(commit)[at]!), ends(commit, "noor")[end]![0]];
      const first = { _tag: "observe", data: { commit: commitOf(2) } } as const;
      const shown = yield* Stream.fromIterable([...(beside ? [first] : []), null, ...told]).pipe(
        Stream.rechunk(1),
        Stream.map((look) => {
          if (look?._tag === "observe") return look;
          const { token, id } = calls.at(-1) ?? {};
          return look && token && id
            ? ({ _tag: "@followed", data: Tool.succeed(token, { id, commit, look }) } as const)
            : message;
        }),
        program(),
        Stream.runCollect,
        Effect.provideService(
          deliver.Follow,
          deliver.Follow.of({
            contract: deliver.follow,
            call: (input) =>
              Effect.sync(() => {
                calls.push(input);
              }),
          }),
        ),
        Effect.provide(Journal.layerMemory),
      );
      expect(shown).toEqual([
        ...(beside ? [{ commit: first.data.commit, look: null }] : []),
        ...[null, ...told.slice(0, -1)].map((look) => ({ commit, look })),
        beside ? { commit: first.data.commit, look: null } : { commit, look: told.at(-1) },
      ]);
      if (beside) expect(calls.shift()?.message).toEqual(first);
      expect(calls.map(({ seen }) => seen)).toEqual([null, ...told.slice(0, -1)]);
      expect(new Set(calls.map(({ token }) => token.id)).size).toBe(calls.length);
      for (const { id, message: asked } of calls)
        expect([id, asked]).toEqual([calls[0]!.id, message]);
    }),
  settings,
);
