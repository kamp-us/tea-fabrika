// Another program behind a role than the one its script was loaded with, as a start file's `with` can choose it.
import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result } from "effect";

import { lend } from "./Bindings.ts";
import { type World, world } from "./BorrowedLines.test-support.ts";
import { root } from "./Pack.test-support.ts";
import { scriptStart } from "./Script.ts";
import { LineClaim } from "./Start.ts";
import { depth, draws } from "./Tree.test-support.ts";

const times = { ...depth, timeout: 240_000 };
const lined = (word: string) => `from ./tickets use note_log, pending_updates
use @provider
inputs look u.look
note_log as log
pending_updates as u
@u: pending -> @log.confirm
@provider: ${word} -> @log.confirm`;
const called = (inner: string) => `from . use ${inner}
use @y
inputs look i.look
${inner} with { provider: @y } as i`;
const scripts = {
  says: lined("synced"),
  fits: lined("failed"),
  says_below: called("says"),
  fits_below: called("fits"),
};

/** Start a script as a start file does whose `with` chose this process for the script's one role. */
const chosen = Effect.fnUntraced(function* (
  f: World,
  script: keyof typeof scripts,
  board: Effect.Success<ReturnType<World["serve"]>>,
) {
  const program = f.programs.find((one) => Program.binding(one).name === root + "/" + script)!;
  const role = script.endsWith("below") ? "y" : "provider";
  const lent = yield* f.ledger.transaction((tx) => lend(tx, role, board.to));
  const name = Process.Name.make("job_" + script);
  const spec = Result.getOrThrow(scriptStart(program)!.spec(name, "public", {}, [lent], [role]));
  const answer = yield* f.registry
    .start(spec, {
      root: f.root,
      caller: { name: "root", pid: Process.Pid.make("root") },
      id: "chosen-" + script,
    })
    .pipe(Effect.provideService(LineClaim, ProcessLedger.streamOf(name)));
  if (answer._tag !== "started") return yield* Effect.die(new Error(JSON.stringify(answer)));
  return { name, id: answer.id!, room: "public", computer: f.computer };
});

// B16. Plant: look at the program the script was loaded with. The job then starts, and stops for good at the first such word.
it.effect.prop(
  "B16 property: a script given another program than the one it was loaded with ends before any step starts when a line does not fit it, here or in a script it calls, and runs when every line does",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, scripts, [], { provider: "provider", y: "provider" });
      const board = yield* f.serve("board", "noted");
      const all = ["fits", "fits_below", "says", "says_below"] as const;
      for (const script of draw.order ? all : all.toReversed()) {
        const job = yield* chosen(f, script, board);
        yield* f.tell(job, "look", 3);
        yield* f.still;
        for (const word of ["synced", "failed"]) yield* f.tell(board.to, word, 4);
        yield* f.still;
        if (script.startsWith("says")) {
          expect(yield* f.over(job), script).toBe(true);
          expect(yield* f.children(job), script).toEqual([]);
          expect(yield* f.reasons(job), script).toContain("BindingRefused");
          continue;
        }
        const inner = script === "fits" ? job : yield* f.child(job.id, 0);
        const log = yield* f.child(inner.id, 0);
        expect(yield* f.inbox(log, inner), script).toEqual([
          ["confirm", 3],
          ["confirm", 4],
        ]);
        expect(yield* f.over(job), script).toBe(false);
      }
    }).pipe(Effect.scoped),
  times,
);
