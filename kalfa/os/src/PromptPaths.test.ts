// A start that the check of its real roles refuses is answered at the prompt, and never ends the room that would run it.
import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";

import { world } from "./BorrowedLines.test-support.ts";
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
};
const refused = [
  // One process under both roles is a loop without a limit.
  ["named with { a: @one, b: @one } as bad", "cycle"],
  // An arrow needs a process for each of its roles.
  ["named with { a: @one } as bad", "binding"],
  ["named as bad", "binding"],
] as const;

// Plant: drop the check from the prompt, and the first line is accepted.
it.effect.prop(
  "F5 property: a start whose roles make a loop or leave an arrow open is refused at the prompt, saves nothing, and the next start runs",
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

/** A script with a line between its two roles, and one that calls it and fills both from its own steps. */
const owed = "use @a\nuse @b\n@a: pending -> @b.look";
const lends = (b: "one" | "two", open = "") => `from . use owed
from ./tickets use pending_updates, sync_log
${open && "use @provider\nsync_log as log"}
pending_updates as one
pending_updates as two
owed with { a: @one, b: @${b} } as i
@one: pending -> pending
@two: pending -> pending
${open}`;
// Plant: judge no line of a called script when its caller loads.
it.effect.prop(
  "F5 property: a script that lends one step of its own to both roles of a called script is a loop when it loads, so no prompt can have it, and one that lends two steps loads and starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(world(draw, { owed, ring: lends("one") }))).toMatchObject({
        code: "cycle",
      });
      const f = yield* world(draw, { owed, apart: lends("two") });
      const job = yield* f.start("apart as job", {});
      yield* f.child(job.id, 0);
    }).pipe(Effect.scoped),
  depth,
);
// Plant: ask nothing at the prompt of a script whose loop is among its own steps.
it.effect.prop(
  "F5 property: the same loop in a script that has a role of its own still open is refused at the prompt and saves nothing, and one that lends two steps starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const open = "@provider: synced -> @log.confirm";
      const f = yield* world(draw, { owed, ring: lends("one", open), apart: lends("two", open) });
      const x = yield* f.serve("x", "provider");
      const before = (yield* facts(f.ledger)).length;
      expect(yield* f.type("ring with { provider: @x } as bad", { x })).toMatchObject({
        _tag: "refused",
        fault: { code: "cycle" },
      });
      expect((yield* facts(f.ledger)).length).toBe(before);
      const job = yield* f.start("apart with { provider: @x } as job", { x });
      yield* f.child(job.id, 0);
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
  return { source: calls(0), called };
};
const start = "named with { a: @one } as job";
// Plant: refuse an arrow on a lent process, in the started script or in one it calls.
it.effect.prop(
  "F5 property: an arrow on a lent process starts at the prompt and in the room however many scripts down it is",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, below(1 + (draw.id % 3), true));
      const actors = { one: yield* f.serve("one") };
      status(yield* (yield* f.prompt(actors)).line(start), "accepted");
      const old = yield* f.prompt(actors, f.unchecked);
      status(yield* old.line(start.replace("job", "old")), "accepted");
      const results = (yield* decisions(f.ledger, 2)) as { result: object }[];
      expect(results.map(({ result }) => result)).toMatchObject([
        { _tag: "started" },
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
