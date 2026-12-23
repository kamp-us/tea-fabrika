// How a script takes a step that answers once and was refused: as `ended`, and never as one of the step's own events.
import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Option, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Script, Tree } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { comes } from "./ScriptOrder.test-support.ts";
import { lab } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const final = Schema.Struct({}).annotate({ final: true });
const reasons = ["denied", "invalid", "unavailable"] as const;

// A8. Plants: leave the process open after a refused step; leave out `ended` for a native step, and no script moves.
it.effect.prop(
  "SR1 a refused step ends its script, at each level, unless the script has a line for `ended`",
  {
    ...draws,
    handled: Schema.Boolean,
    reason: Schema.Literals(reasons),
    levels: Schema.Literals([0, 1, 2]),
  },
  ({ handled, reason, levels, ...draw }) =>
    Effect.gen(function* () {
      const declaration = Program.make("ask", {
        args: {},
        inputs: {
          "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: [] }),
        },
        events: { done: final, failed: final },
        outputs: {},
        startup: { actions: [] },
        needs: [],
      });
      const implementation = Program.implement(declaration, {
        inputs: { "@wake": () => Effect.fail(new Program.Refused({ reason })) },
      });
      const lines = (step: string, more: string) =>
        `from . use ${step}\noutputs done {}\n        failed {}\n${handled ? "        gone {}\n" : ""}${step} as step\n` +
        `@step: done -> done!\n@step: failed -> failed!${handled ? more : ""}`;
      const names = ["task", "outer", "outmost"];
      const pack = yield* build([
        native("ask", { declaration, implementation }, version(1)),
        script("task", lines("ask", "\n@step: ended -> gone!")),
        script("outer", lines("task", "\n@step: gone -> gone!")),
        script("outmost", lines("outer", "\n@step: gone -> gone!")),
      ]);
      const view = yield* lab(draw);
      for (const change of pack.changes) yield* view.change(change);
      const plan = yield* Script.prepare(pack, root, names[levels]!).pipe(
        Effect.provideService(Tree, yield* view.browser()),
      );
      const f = yield* lab(draw, plan.programs);
      for (const change of pack.changes) yield* f.change(change);
      const { runner, ledger, computer, project, guest } = f;
      const p = commands(
        runner,
        { place: computer, project },
        [guest],
        plan.programs,
        f.root,
        Context.make(Ledger, ledger),
      );
      const registry = yield* ProcessLedger.recover({
        programs: plan.programs,
        place: computer,
        versions: plan.versions,
        sendFrom: p.sendFrom,
      }).pipe(
        Effect.provideService(ScriptHost, p.scripts),
        Effect.provideService(Tree, yield* f.browser()),
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
      const name = Process.Name.make("job");
      const spec = Result.getOrThrow(plan.spec(name, "public", {}, []));
      const { id } = started(yield* registry.start(spec, { id: "job" }));
      yield* f.run(
        p.submit({ name, id, room: "public", computer }, delivery("wake"), { _tag: "@wake" }),
      );
      const program = plan.programs.find((one) => one === spec.program)!;
      const seen = ledger
        .transaction((tx) => ({
          read: ProcessLedger.publications(tx, {
            name,
            id,
            version: plan.versions.get(program)!,
            program,
          }),
        }))
        .pipe(
          Effect.flatMap(({ read }) => read),
          Effect.map(Option.match({ onNone: () => [], onSome: ({ events }) => events })),
        );
      const events = yield* comes(
        "the end of the step",
        Effect.map(
          seen,
          Option.liftPredicate((all) => all.length > 0),
        ),
        TestClock.adjust(recheck),
      );
      // The same end for every reason. It is never the step's own `failed`.
      expect(events.map(({ event }) => event)).toEqual([
        handled
          ? { _tag: "ending", name: "gone", data: {} }
          : { _tag: "ended", reason: { _tag: "defect", class: "Refused" } },
      ]);
    }).pipe(Effect.scoped),
  // Longer than one wait of `comes`, so a stuck run names what it waited for.
  { ...depth, timeout: 120_000 },
);
