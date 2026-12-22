import { expect, it } from "@effect/vitest";
import { rowOf } from "@kalfa/fabsh";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Schema } from "effect";

import { Script, Tree } from "./index.ts";
import { answers } from "./Inspect.ts";
import { inspectHost } from "./InspectHost.ts";
import { build, install, native, root, script, version } from "./Pack.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";

const need = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof need>>()(
  "inspect-host-test/watch",
) {}
const push = Program.make("push", {
  args: {},
  inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [{ service: Watch, contract: need }],
});
const files = [
  script("task", "from ./child use push\ninputs go p.go\npush as p"),
  native("child/push", {
    declaration: push,
    implementation: Program.implement(push, { inputs: { go: () => Effect.void } }),
  }),
];
type Case = {
  /** The one room somebody may not read: the inspected program's, or its step's. */
  readonly hidden?: "task" | "push";
  readonly reader?: "asker" | "other" | "both";
  /** Everyone reads `public`. Only the asker reads `closed`, and nobody reads `mute`, where the asker may still work. */
  readonly lands: "public" | "closed" | "mute";
  readonly agent?: true;
  readonly shown: boolean;
};
/** Each refusal has one cause, and stands beside the nearest case that answers. */
const cases: readonly Case[] = [
  { lands: "public", agent: true, shown: true },
  { hidden: "task", reader: "both", lands: "public", shown: true },
  { hidden: "task", reader: "both", lands: "public", agent: true, shown: false },
  { hidden: "task", reader: "asker", lands: "public", shown: false },
  { hidden: "task", reader: "asker", lands: "closed", agent: true, shown: true },
  { hidden: "task", reader: "other", lands: "mute", shown: false },
  { hidden: "push", reader: "asker", lands: "public", shown: false },
  { hidden: "push", reader: "other", lands: "mute", shown: false },
  { hidden: "push", reader: "asker", lands: "mute", shown: true },
];

// I6. Plants: check only the person who asks, leave agents out, or check only the inspected program's own room, and this is red.
it.effect.prop(
  "I6 property: deps and help answer only when the asker and everyone who reads the room the answer lands in may read every program it names",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const source = yield* install(draw, files);
      const plan = yield* Script.prepare(source.pack, root, "task").pipe(
        Effect.provideService(Tree, source.tree),
      );
      for (const { hidden, reader, lands, agent, shown } of cases) {
        const f = yield* lab(draw);
        for (const change of (yield* build(files)).changes) yield* f.change(change);
        const tree = yield* f.browser();
        const at = hidden === "push" ? root + "/child" : root;
        const secret = (yield* tree.open(at)).read.room;
        if (hidden) {
          yield* f.change({ _tag: "restricted", room: secret });
          if (reader !== "other") yield* f.grant(secret, "reader");
          if (reader !== "asker") yield* f.grant(secret, "reader", f.me);
        }
        if (lands !== "public") yield* f.add("public", lands, lands, "own");
        if (lands === "closed") yield* f.grant(lands, "reader");
        if (lands !== "public") yield* f.grant(lands, "user");
        if (agent) yield* f.summon;
        const { to } = yield* f.start(lands);
        yield* f.run(f.p.submit(to, f.local, "go"));
        const [mail] = yield* read(f.ledger, f.inbox);
        const { candidates } = installation(plan.programs, plan.versions);
        const facts = { ledger: f.runner, project: f.project };
        const inspect = answers(inspectHost({ ...facts, candidates }));
        // This host still has another version installed, which the project's tree does not list.
        const older = answers(
          inspectHost({ ...facts, candidates: (name) => candidates(name, plan.version) }),
        );
        const target = {
          program: {
            name: "task",
            version: plan.version,
            source: { room: "bin", registration: plan.registration },
          },
        };
        const ask = <A>(answer: Effect.Effect<A>) =>
          answer.pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
        const deps = yield* ask(inspect.deps(target, mail!.metadata));
        const help = yield* ask(inspect.help(target, mail!.metadata));
        if (shown) {
          expect(deps).toEqual({ _tag: "listed", uses: plan.uses.map(rowOf) });
          expect(help).toMatchObject({
            _tag: "described",
            name: "task",
            roles: [{ role: "changes" }],
          });
        } else {
          expect(deps).toEqual({ _tag: "refused", reason: "denied" });
          expect(help).toEqual({ _tag: "refused", reason: "denied" });
        }
        const unlisted = { program: { ...target.program, version: version(9) } };
        expect(yield* ask(older.deps(unlisted, mail!.metadata))).toEqual({
          _tag: "refused",
          reason: "unknown",
        });
        for (const wrong of [
          { ...target.program, version: version(9) },
          { ...target.program, source: { room: "bin", registration: root + "/other" } },
          { name: "task", version: plan.version },
        ])
          expect(yield* ask(inspect.deps({ program: wrong }, mail!.metadata))).toEqual({
            _tag: "refused",
            reason: "unknown",
          });
      }
    }).pipe(Effect.scoped),
  depth,
);
