// A start that the check of its real roles refuses is answered at the prompt, and never ends the room that would run it.
import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { Script } from "./index.ts";
import { lab, line } from "./PromptBinding.test-support.ts";
import { decisions, facts } from "./RoomFlow.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

// The arrow makes a loop once both roles are one process.
const loop = {
  source: `from . use pull
use @a
use @b
inputs go p.go
pull with { changes: @a } as p
@a: told -> @b.go {}`,
  roles: ["a", "b"],
};
const refused = [
  // One process under both roles is a loop without a limit.
  ["named with { a: @one, b: @one } as bad", "cycle"],
  // An arrow needs a process for each of its roles.
  ["named with { a: @one } as bad", "binding"],
  ["named as bad", "binding"],
  // The runner has no way to deliver an arrow on a lent process, so such a job would end before its first step.
  ["named with { a: @one, b: @two } as bad", "unsupported"],
] as const;

// Plant: drop the check from the prompt, and the first line is accepted.
it.effect.prop(
  "F5 property: a start whose roles make a loop, leave an arrow open or lend an arrow is refused at the prompt, saves nothing, and the next start runs",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, loop);
      const one = yield* f.serve("one");
      const two = yield* f.serve("two");
      const p = yield* f.prompt({ one, two, misfit: yield* f.serve("misfit", "other") });
      const before = (yield* facts(f.ledger)).length;
      for (const [source, code] of [
        ...refused,
        // This process is another program, which need not say the event.
        ["named with { a: @misfit, b: @one } as bad", "binding"],
      ])
        expect(yield* p.line(source!), source).toMatchObject({
          _tag: "refused",
          fault: { code },
        });
      expect(yield* f.sends).toEqual([]);
      expect((yield* facts(f.ledger)).length).toBe(before);
      status(yield* p.line(line(f.role, "one")), "accepted");
      expect(yield* decisions(f.ledger, 1)).toMatchObject([{ result: { _tag: "started" } }]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: let the refusal die in the room, and the good start is never decided.
it.effect.prop(
  "F5 property: a saved start that its own check refuses is a refused start in the room, and the next line starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, loop);
      const actors = { one: yield* f.serve("one"), two: yield* f.serve("two") };
      const old = yield* f.prompt(actors, f.unchecked);
      for (const [source] of refused) status(yield* old.line(source), "accepted");
      const p = yield* f.prompt(actors);
      status(yield* p.line(line(f.role, "one")), "accepted");
      const count = refused.length + 1;
      const results = (yield* decisions(f.ledger, count)) as { result: object }[];
      expect(results.map(({ result }) => result)).toMatchObject([
        ...refused.map(() => ({ _tag: "refused", reason: "invalid" })),
        { _tag: "started" },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

/** `named` lends its role down this many calls, to a script that has an arrow on it or only passes it to a step. */
const below = (levels: number, arrow: boolean) => {
  const last = `from . use pull
use @a
inputs go q.go
pull with { changes: @a } as q
${arrow ? "@a: told -> @q.go {}" : ""}`;
  const name = (i: number) => "level" + i;
  const calls = (i: number) => `from . use ${name(i)}
use @a
inputs go p.go
${name(i)} with { a: @a } as p`;
  const called = Object.fromEntries(
    Array.from({ length: levels }, (_, i) => [name(i), i + 1 === levels ? last : calls(i + 1)]),
  );
  return { source: calls(0), called, roles: ["a"] };
};
const start = "named with { a: @one } as job";
// Plant: look for the arrow in the started script alone, and the prompt accepts a job that ends before its first step.
it.effect.prop(
  "F5 property: an arrow on a lent process is refused at the prompt and in the room however many scripts down it is",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const levels = 1 + (draw.id % 3);
      const f = yield* lab(draw, below(levels, true));
      const actors = { one: yield* f.serve("one") };
      const p = yield* f.prompt(actors);
      const before = (yield* facts(f.ledger)).length;
      expect(yield* p.line(start)).toMatchObject({
        _tag: "refused",
        fault: { code: "unsupported" },
      });
      expect(yield* f.sends).toEqual([]);
      expect((yield* facts(f.ledger)).length).toBe(before);
      status(yield* (yield* f.prompt(actors, f.unchecked)).line(start), "accepted");
      status(yield* p.line(line(f.role, "one")), "accepted");
      const results = (yield* decisions(f.ledger, 2)) as { result: object }[];
      expect(results.map(({ result }) => result)).toMatchObject([
        { _tag: "refused", reason: "invalid" },
        { _tag: "started" },
      ]);
    }).pipe(Effect.scoped),
  depth,
);
it.effect.prop(
  "F5 property: a lent process that called scripts only pass on starts, however many scripts down its step is",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, below(1 + (draw.id % 3), false));
      const p = yield* f.prompt({ one: yield* f.serve("one") });
      status(yield* p.line(start), "accepted");
      expect(yield* decisions(f.ledger, 1)).toMatchObject([{ result: { _tag: "started" } }]);
    }).pipe(Effect.scoped),
  depth,
);

// The room looks at the saved ids alone. The job itself waits for a service that left, and ends when none comes back.
it.effect.prop(
  "F5 property: a service that ends right after the prompt took the line leaves the room deciding this start and the next",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const actors = { gone: yield* f.serve("gone"), kept: yield* f.serve("kept") };
      const p = yield* f.prompt(actors);
      status(yield* p.line(line(f.role, "gone")), "accepted");
      yield* f.stop(actors.gone.to.name);
      status(yield* p.line(line(f.role, "kept").replace("as job", "as next")), "accepted");
      const results = (yield* decisions(f.ledger, 2)) as { result: { to: { id: never } } }[];
      expect(results).toMatchObject([
        { result: { _tag: "started" } },
        { result: { _tag: "started" } },
      ]);
      yield* f.appended(ProcessLedger.streamOf(Script.childName(results[1]!.result.to.id, 0)));
    }).pipe(Effect.scoped),
  depth,
);
