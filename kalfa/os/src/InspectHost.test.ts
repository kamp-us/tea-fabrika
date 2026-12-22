import { expect, it } from "@effect/vitest";
import { rowOf } from "@kalfa/fabsh";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Schema } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { Script, Tree } from "./index.ts";
import { answers } from "./Inspect.ts";
import { inspectHost } from "./InspectHost.ts";
import { build, install, native, root, script, version } from "./Pack.test-support.ts";
import { lab as promptLab, line } from "./PromptBinding.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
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

// I6. Plants: leave out the borrowed service's room, check only the person who asks, or leave agents out, and this is red.
it.effect.prop(
  "I6 property: help --process names a borrowed service only when the asker, every other reader of the answer and each of their agents may read its room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* promptLab(draw);
      const at = "closed" + draw.id;
      yield* f.add("public", at, at, "own");
      yield* f.grant(at, "user");
      const svc = yield* f.serve("svc", "listener", at);
      const p = yield* f.prompt({ chosen: svc });
      status(yield* p.line(line(f.role, "chosen")), "accepted");
      const [decision] = (yield* decisions(f.ledger, 1)) as { result: { to: typeof svc.to } }[];
      const job = decision!.result.to;
      // The room's flow stands for a `help` started there: its messages come from the same person and land in the same room.
      const [saved] = yield* f.run(f.p.find());
      const [mail] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
      const { help } = answers(
        inspectHost({ ledger: f.ledger, project: f.project, candidates: () => [] }),
      );
      const ask = help({ process: job.name }, mail!.metadata).pipe(
        Effect.provideService(ProcessLedger.Recipient, saved!.to.id!),
      );
      const shown = {
        _tag: "described",
        name: job.name,
        roles: [{ role: f.role, chosen: { _tag: "process", to: svc.to } }],
      };
      const denied = { _tag: "refused", reason: "denied" };
      // The owner reads the service's room, and the person who asks may only use it.
      yield* f.grant(at, "reader", f.me);
      expect(yield* ask).toEqual(denied);
      yield* f.grant(at, "reader");
      expect(yield* ask).toMatchObject(shown);
      yield* f.grant(at, "reader", f.me, "Delete");
      expect(yield* ask).toEqual(denied);
      yield* f.grant(at, "reader", f.me);
      expect(yield* ask).toMatchObject(shown);
      // An agent reads the public room, but its person's access to the closed one does not reach it.
      const agent = yield* f.summon;
      expect(yield* ask).toEqual(denied);
      yield* f.grant(at, "agentReader", `agent:${encodeURIComponent(agent.id)}`);
      expect(yield* ask).toMatchObject(shown);
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plant: answer only for a script whose start is accepted, and this is red.
it.effect.prop(
  "I5 property: deps and help say the same of a script with an edge on a borrowed service, which the runner cannot start yet, as of one without",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const listener = Program.make("listener", {
        args: {},
        inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
        outputs: {},
        events: { told: Schema.Struct({}) },
        startup: { actions: [] },
        needs: [],
        provides: [need],
      });
      const text =
        "from . use push\nuse @watcher\ninputs go p.go\npush with { changes: @watcher } as p";
      const files = [
        native("push", {
          declaration: push,
          implementation: Program.implement(push, { inputs: { go: () => Effect.void } }),
        }),
        native("listener", {
          declaration: listener,
          implementation: Program.implement(listener, { inputs: { go: () => Effect.void } }),
        }),
        script("plain", text),
        script("edge", text + "\n@watcher: told -> @p.go {}"),
      ];
      const source = yield* install(draw, files);
      const f = yield* lab(draw);
      for (const change of source.pack.changes) yield* f.change(change);
      const { to } = yield* f.start();
      yield* f.run(f.p.submit(to, f.local, "go"));
      const [mail] = yield* read(f.ledger, f.inbox);
      const registration = root + "/listener";
      const actors = new Map([
        ["watcher", { declaration: listener, registration, version: version(1), room: "public" }],
      ]);
      const lent = { ...to, name: Process.Name.make("svc"), role: "watcher" };
      for (const name of ["plain", "edge"]) {
        const plan = yield* Script.prepare(source.pack, root, name, actors).pipe(
          Effect.provideService(Tree, source.tree),
        );
        const start = plan.spec(Process.Name.make("job"), "public", {}, [lent]);
        if (name === "plain") expect(start).toMatchObject({ _tag: "Success" });
        else expect(start).toMatchObject({ _tag: "Failure", failure: { code: "unsupported" } });
        const { candidates } = installation(plan.programs, plan.versions);
        const inspect = answers(inspectHost({ ledger: f.runner, project: f.project, candidates }));
        const target = {
          program: {
            name,
            version: plan.version,
            source: { room: "bin", registration: plan.registration },
          },
        };
        const ask = <A>(answer: Effect.Effect<A>) =>
          answer.pipe(Effect.provideService(ProcessLedger.Recipient, to.id));
        const use = { role: "watcher", choice: { _tag: "outstanding" } };
        const deps = yield* ask(inspect.deps(target, mail!.metadata));
        expect(deps).toEqual({ _tag: "listed", uses: plan.uses.map(rowOf) });
        expect(deps).toMatchObject({
          uses: expect.arrayContaining([
            expect.objectContaining({
              ...use,
              requirement: {
                _tag: "actor",
                role: "watcher",
                program: registration,
                version: version(1),
              },
            }),
            expect.objectContaining({
              ...use,
              requirement: expect.objectContaining({ _tag: "operation", role: "changes" }),
            }),
          ]),
        });
        expect(yield* ask(inspect.help(target, mail!.metadata))).toMatchObject({
          _tag: "described",
          name,
          roles: [{ role: "watcher" }],
        });
      }
    }).pipe(Effect.scoped),
  depth,
);
