import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Result, Schema } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { started } from "./node.test-support.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { Input } from "./programs/Flow.ts";
import { decisions, facts, mailOf } from "./RoomFlow.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const blank = {
  args: {},
  inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
  outputs: {},
  events: {},
  startup: { actions: [] },
  needs: [],
};
const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "prompt-binding-test/watch",
) {}

/** A script whose caller supplies `role`: from its step's need, or from its own `use`. */
const scripts = {
  changes: "from . use push\ninputs go p.go\npush as p",
  own: "from . use push\nuse @own\ninputs go p.go\npush with { changes: @own } as p",
  both: "from . use push\nuse @own\ninputs go p.go\npush with { changes: @own } as p\npush as q",
} as const;

/** A room host with a script, its native step, a service that serves the step and one that does not. */
const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  open?: "both",
) {
  const role = draw.order ? "changes" : "own";
  const push = Program.make("push", { ...blank, needs: [{ service: Watch, contract: watch }] });
  const { pack, tree } = yield* install(draw, [
    script("task", scripts[open ?? role]),
    native("push", {
      declaration: push,
      implementation: Program.implement(push, { inputs: { go: () => Effect.void } }),
    }),
  ]);
  const plan = yield* Script.prepare(pack, root, "task").pipe(Effect.provideService(Tree, tree));
  const service = (name: string, provides: NonNullable<Program.Declaration["provides"]>) => {
    const declaration = Program.make(name, { ...blank, provides });
    const implementation = Program.implement(declaration, { inputs: { go: () => Effect.void } });
    return {
      declaration,
      program: Result.getOrThrow(Program.bind({ declaration, implementation })),
    };
  };
  const kinds = {
    listener: { ...service("listener", [watch]), version: version(7) },
    other: { ...service("other", []), version: version(8) },
  };
  const programs = [
    ...plan.programs,
    kinds.listener.program,
    kinds.other.program,
  ] as readonly Program.Any[];
  const versions = new Map<Program.Any, string>([
    ...plan.versions,
    [kinds.listener.program, kinds.listener.version],
    [kinds.other.program, kinds.other.version],
  ]);
  const f = yield* fixture(draw, [...programs, shared.program]);
  for (const change of pack.changes) yield* f.change(change);
  const place = { project: f.project, place: f.computer };
  const computer = { _tag: "project", ...place } as const;
  const top = id();
  const raw = Context.make(Ledger, f.ledger);
  const { runner } = yield* stamped(raw, [f.guest]);
  const rooms = roomHost({ computer, programs, versions }, runner, top, raw);
  const { sendDoor, tree: sources } = yield* f.bind([f.guest]);
  const p = commands(runner, place, [f.guest], rooms.programs, top, raw, rooms);
  const contract = watch;
  const registry = yield* rooms
    .recover(p.sendFrom, p.scripts)
    .pipe(
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, runner),
      Effect.provideService(Tree, sources),
      Effect.provideService(ScriptHost, p.scripts),
      Effect.provideService(Watch, { contract, call: Effect.succeed }),
    );
  let count = 0;
  /** A running service of the project, as the prompt's host offers it under a name. */
  const serve = Effect.fnUntraced(function* (
    name: string,
    kind: keyof typeof kinds = "listener",
    room = "public",
  ) {
    const { program, declaration, version } = kinds[kind];
    const child = { name: Process.Name.make(name), program, version, room };
    const caller = { name: "root", pid: Process.Pid.make("root") };
    const answer = started(yield* registry.start(child, { root: top, caller, id: name + count++ }));
    const to = { name: child.name, id: answer.id!, room, computer: f.computer };
    return { to, declaration, version, registration: Program.binding(program).name };
  });
  type Binding = Effect.Success<ReturnType<typeof serve>>;
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, sendDoor));
  const prompt = (actors: Readonly<Record<string, Binding>>) =>
    run(
      p
        .fabsh({
          packs: new Map([["sample", pack]]),
          script: () => Effect.succeed(plan.declaration),
          top: (name) => actors[name],
        })
        .prompt("/public"),
    );
  const sends = read(f.ledger);
  /** Wait for the first entry of a stream. */
  const appended = Effect.fnUntraced(function* (stream: string) {
    while ((yield* read(f.ledger, stream)).length === 0)
      yield* f.ledger.wait(stream, Revision.make(0));
  });
  return { ...f, role, run, p, prompt, serve, sends, appended };
});
const line = (role: string, actor: string, program = "task") =>
  `${program} with { ${role}: @${actor} } as job`;

// I4. Plant: hand the plan no bindings (what main did), and this is red.
it.effect.prop(
  "I4 property: a prompt with on a script saves the chosen process id, and its steps start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.serve("svc" + draw.word);
      const p = yield* f.prompt({ chosen: svc });
      const reply = yield* p.line(line(f.role, "chosen"));
      expect(reply).toMatchObject({ _tag: "accepted" });
      const [saved] = yield* f.run(f.p.find());
      const [mail] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
      expect(mailOf(mail!).message).toMatchObject({
        start: { bindings: [{ role: f.role, to: svc.to }] },
      });
      yield* f.appended("os/steps");
      const [decision] = (yield* decisions(f.ledger, 1)) as { result: { to: typeof svc.to } }[];
      const { to } = decision!.result;
      const [start] = yield* read(f.ledger, ProcessLedger.streamOf(to.name));
      expect(start!.body).toMatchObject({
        args: { borrowed: [{ ...svc.to, role: f.role }], chosen: [f.role] },
      });
      // A launch whose role is missing or never served ends before its first step.
      yield* f.appended(ProcessLedger.streamOf(Script.childName(to.id, 0)));
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plants: give every role the first service, or keep only the first role, and this is red.
it.effect.prop(
  "I4 property: each role of one with keeps its own service, whatever the services are called",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, "both");
      // Each service has the other role's name.
      const actors = { changes: yield* f.serve("a"), own: yield* f.serve("b") };
      const p = yield* f.prompt(actors);
      const pairs = ["own: @changes", "changes: @own"];
      if (draw.order) pairs.reverse();
      status(yield* p.line(`task with { ${pairs.join(", ")} } as job`), "accepted");
      yield* f.appended("os/steps");
      const [decision] = (yield* decisions(f.ledger, 1)) as {
        result: { to: typeof actors.own.to };
      }[];
      const [start] = yield* read(f.ledger, ProcessLedger.streamOf(decision!.result.to.name));
      const { borrowed } = (start!.body as { args: { borrowed: { role: string }[] } }).args;
      expect(new Map(borrowed.map(({ role, ...to }) => [role, to]))).toEqual(
        new Map([
          ["own", actors.changes.to],
          ["changes", actors.own.to],
        ]),
      );
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plants: drop the lookup's refusal, the fit check or the refusal of a program that is no script, and this is red.
it.effect.prop(
  "I4 property: an unknown or private actor, a role the script does not leave open, a service that does not fit and a native program each refuse and save nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.serve("svc");
      const actors = {
        chosen: svc,
        misfit: yield* f.serve("misfit", "other"),
        hidden: { ...svc, to: { ...svc.to, name: Process.Name.make("steps/" + svc.to.id + "/a") } },
        gone: { ...svc, to: { ...svc.to, id: id() } },
        relabeled: { ...svc, version: version(9) },
      };
      const p = yield* f.prompt(actors);
      const before = (yield* facts(f.ledger)).length;
      for (const [source, code] of [
        [line(f.role, "nobody"), "unknown-actor"],
        [line(f.role, "hidden"), "unknown-actor"],
        [line("absent", "chosen"), "binding"],
        [line(f.role, "misfit"), "binding"],
        [line("changes", "chosen", "push"), "unsupported"],
        [line(f.role, "gone"), "denied"],
        [line(f.role, "relabeled"), "denied"],
      ] as const)
        expect(yield* p.line(source), source).toMatchObject({ _tag: "refused", fault: { code } });
      expect(yield* f.sends).toEqual([]);
      expect((yield* facts(f.ledger)).length).toBe(before);
      status(yield* p.line(line(f.role, "chosen")), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plants: leave the service's room out of admission, or ask the same of an edge's ends, and this is red.
it.effect.prop(
  "I4 property: a sender who may not use the service's room is refused before anything is saved, and an edge needs no such use",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const at = "closed" + draw.id;
      yield* f.add("public", at, at, "own");
      yield* f.setup(at);
      yield* f.grant(at, "reader");
      const p = yield* f.prompt({ chosen: yield* f.serve("svc", "listener", at) });
      expect(yield* p.line(line(f.role, "chosen"))).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(yield* f.sends).toEqual([]);
      status(yield* p.line("@chosen: ready -> @chosen.go"), "accepted");
      yield* f.grant(at, "user");
      status(yield* p.line(line(f.role, "chosen")), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plant: ask every saved binding for its process, and the host cannot read the line an earlier build saved.
it.effect.prop(
  "I4 property: a start saved with only an actor's name still decodes, beside one with its process",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const to = { name: "svc", id: id(), room: "public", computer: "place" + draw.word };
      const saved = (binding: object) => ({
        _tag: "start",
        start: {
          program: {
            name: "task",
            version: version(draw.word),
            source: { room: "bin", registration: "/bin/task" },
          },
          args: {},
          bindings: [binding],
        },
        selections: [],
      });
      for (const binding of [
        { role: "r" + draw.id, actor: "svc" },
        { role: "r" + draw.id, to },
      ]) {
        const read = yield* Schema.decodeUnknownEffect(Input)(saved(binding), {
          onExcessProperty: "error",
        });
        expect(read).toMatchObject({ start: { bindings: [binding] } });
      }
    }),
  depth,
);
