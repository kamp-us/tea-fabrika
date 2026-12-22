import { expect, it } from "@effect/vitest";
import { rowOf } from "@kalfa/fabsh";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Option, Schema } from "effect";

import { room, world } from "./Bindings.test-support.ts";
import { childName } from "./Bindings.ts";
import {
  answers,
  deps,
  help,
  InspectDeps,
  inspectDeps,
  InspectHelp,
  inspectHelp,
  inspector,
  type InspectHost,
  type Selection,
} from "./Inspect.ts";
import { version } from "./Pack.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const metadata: Program.Metadata = {};
/** A program as the checker selects it for an argument. */
const chosen = (name: string) => ({ name, version: "1" });

/** A world with `deps` and `help` installed and an inspector that records what it reads. */
const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  readable: (at: string) => boolean = () => true,
) {
  const asked: string[] = [];
  const checked: string[] = [];
  let host: InspectHost | undefined;
  // The programs are installed before the host's facts exist, so each call looks the inspector up.
  const services = Context.make(InspectDeps, {
    contract: inspectDeps,
    call: (request) =>
      Effect.suspend(() => Context.get(inspector(host!), InspectDeps).call(request)),
  }).pipe(
    Context.add(InspectHelp, {
      contract: inspectHelp,
      call: (request) =>
        Effect.suspend(() => Context.get(inspector(host!), InspectHelp).call(request)),
    }),
  );
  const f = yield* world(draw, { extra: { programs: [deps, help], services } });
  const selections = new Map<string, Selection>([
    [
      "outer",
      {
        registration: f.plan.registration,
        version: f.plan.version,
        room,
        declaration: f.plan.declaration,
        uses: f.plan.uses,
      },
    ],
  ]);
  host = {
    read: (_, step) =>
      f.ledger
        .transaction((tx) =>
          step({
            tx,
            select: ({ name }) => {
              asked.push(name);
              return Option.fromUndefinedOr(selections.get(name));
            },
            canRead: (rooms) => {
              checked.push(...rooms);
              return rooms.every(readable);
            },
            programRoom: (registration) =>
              registration === f.plan.registration ? "home" : undefined,
          }),
        )
        .pipe(Effect.orDie),
  };
  /** Run one of the installed programs until it ends, and answer the final event it published. */
  const answer = Effect.fnUntraced(function* (program: typeof deps | typeof help, args: object) {
    const to = yield* f.run(program === deps ? "deps" : "help", program, args);
    const version = f.versions.get(program)!;
    const view = f.ledger
      .transaction((tx) => ({
        read: ProcessLedger.publications(tx, { ...to, owner: f.root, program, version }),
      }))
      .pipe(
        Effect.flatMap((s) => s.read),
        Effect.map(Option.getOrUndefined),
      );
    const seen = yield* f.observe(
      "journal/" + to.name + "#" + to.id,
      view,
      (v) => !!v && (v.events.length > 0 || Object.values(v.outputs ?? {}).some((o) => o !== null)),
    );
    const final = seen!.events.flatMap(({ event }) =>
      ProcessLedger.Event.guards.ending(event) ? [{ _tag: event.name, ...Object(event.data) }] : [],
    );
    expect(final).toHaveLength(1);
    yield* f.released(to.name);
    return final[0];
  });
  return { ...f, host: host!, asked, checked, answer };
});

// I1. Plants: answer a script's needs from its declaration alone (drop its uses), and this is red; publish no final event, and this
// is red.
it.effect.prop(
  "I1 property: deps --program ends with the selected version's uses in one typed final event, one row per path, and starts nothing and runs no handler",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const before = (yield* f.registry().whereis(f.job)).pipe(Option.isSome);
      const answer = yield* f.answer(deps, { program: chosen("outer") });
      expect(answer).toEqual({ _tag: "listed", uses: f.plan.uses.map(rowOf) });
      // Two leaves bound to the job's own steps, and one open role each nested script leaves to its caller.
      expect(f.plan.uses.map((u) => [u.path.map((s) => s.step), u.choice._tag, u.role])).toEqual([
        [["p1"], "step", "changes"],
        [["p2"], "step", "changes"],
        [["i1", "p"], "outstanding", "changes"],
        [["i2", "p"], "outstanding", "changes"],
      ]);
      expect(f.asked).toEqual(["outer"]);
      expect(f.checked).toEqual([room]);
      expect(before).toBe(false);
      expect(Option.isSome(yield* f.registry().whereis(f.job))).toBe(false);
      expect(f.calls).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// I2. Plant: skip the read check, and the denied half is red.
it.effect.prop(
  "I2 property: a caller without read ends refused denied and gets no uses; an unknown target and both or neither args end refused",
  {
    ...draws,
    form: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))),
  },
  ({ form, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, () => false);
      const job = yield* f.launch([
        { _tag: "process", role: "changes", to: yield* f.start("svc") },
      ]);
      const inspect = answers(f.host);
      const [target, reason] = [
        [{ program: chosen("outer") }, "denied"],
        [{ process: job.to.name }, "denied"],
        [{ program: chosen("nothing") }, "unknown"],
        [form % 2 ? {} : { program: chosen("outer"), process: job.to.name }, "invalid"],
      ][form]! as [object, string];
      const refused = { _tag: "refused", reason };
      expect(yield* inspect.help(target, metadata)).toEqual(refused);
      expect(yield* f.answer(help, target)).toEqual(refused);
      if (!("process" in target && !("program" in target))) {
        expect(yield* inspect.deps(target, metadata)).toEqual(refused);
        expect(yield* f.answer(deps, target)).toEqual(refused);
      }
      expect(yield* inspect.deps({ process: job.to.name }, metadata)).toEqual({
        _tag: "refused",
        reason: "invalid",
      });
    }).pipe(Effect.scoped),
  depth,
);

// I3. Plant: answer each role with the current holder of its name, and this is red.
it.effect.prop(
  "I3 property: help --process ends described with the ids its launch saved, even after a role's name has a new holder",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.start("svc");
      const job = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      yield* f.stop(svc.name);
      const next = yield* f.start("svc");
      expect(next.id).not.toBe(svc.id);
      const answer = yield* f.answer(help, { process: job.to.name });
      expect(answer).toMatchObject({
        _tag: "described",
        name: job.to.name,
        roles: [{ role: "changes", chosen: { _tag: "process", role: "changes", to: svc } }],
      });
    }).pipe(Effect.scoped),
  depth,
);

// I6. Plants: check only the job's own room, skip the program's room or skip the borrowed service's room, and this is red.
it.effect.prop(
  "I6 property: help --process answers only when the rooms of the job, its program and each service it was given may all be read",
  draws,
  (draw) =>
    Effect.gen(function* () {
      let closed: string | undefined;
      const f = yield* lab(draw, (at) => at !== closed);
      const svc = yield* f.start("svc", true, "elsewhere");
      const { to } = yield* f.launch([{ _tag: "process", role: "changes", to: svc }]);
      const ask = answers(f.host).help({ process: to.name }, metadata);
      expect(yield* ask).toMatchObject({ _tag: "described", roles: [{ chosen: { to: svc } }] });
      // Each room alone is enough to refuse.
      for (closed of [room, "home", "elsewhere"])
        expect(yield* ask, closed).toEqual({ _tag: "refused", reason: "denied" });
    }).pipe(Effect.scoped),
  depth,
);

// I6. Plant: answer each entry as its launch saved it, and this is red.
it.effect.prop(
  "I6 property: help --process gives the role alone for a step of the calling script, and only its address for a process",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.start("svc");
      const step = {
        _tag: "sibling",
        role: "step",
        name: childName(svc.id, draw.id % 9),
        version: version(draw.word),
      } as const;
      const lent = { _tag: "process", role: "changes", to: svc } as const;
      const { to } = yield* f.launch([step, lent]);
      const answer = yield* answers(f.host).help({ process: to.name }, metadata);
      expect(answer).toMatchObject({ _tag: "described" });
      expect("roles" in answer && answer.roles).toEqual([
        { role: "step" },
        { role: "changes", chosen: lent },
      ]);
    }).pipe(Effect.scoped),
  depth,
);
