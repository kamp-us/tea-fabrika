import { Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Result, Schema } from "effect";

import { maxAge } from "./Defaults.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { started } from "./node.test-support.ts";
import { install, native, root, script, version } from "./Pack.test-support.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands, ScriptHost } from "./Send.ts";
import { fixture } from "./Tree.test-support.ts";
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
} as const;

/**
 * A room host with a script, its native step, a service that serves the step and one that does not. With `named`, a second
 * script of that source with a step named `pull`, whose project names the serving service for the roles. `called` has the
 * scripts it calls.
 */
export const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  named?: {
    readonly source: string;
    readonly roles: readonly string[];
    readonly called?: Readonly<Record<string, string>>;
    /** `pull` takes an age, the serving service answers one too, as `/etc/config` would, and so does a third kind, `urgent`. */
    readonly ages?: boolean;
  },
) {
  const role = draw.order ? "changes" : "own";
  const ages = named?.ages ?? false;
  // A step for each script, so the two plans share no program.
  const step = (name: string, aged = false) => {
    const declaration = Program.make(name, {
      ...blank,
      ...(aged
        ? { args: { age: Schema.Duration } }
        : { needs: [{ service: Watch, contract: watch }] as const }),
    });
    const implementation = Program.implement(declaration, { inputs: { go: () => Effect.void } });
    return native(name, { declaration, implementation });
  };
  const { pack, tree } = yield* install(draw, [
    script("task", scripts[role]),
    ...(named ? [script("named", named.source), step("pull", ages)] : []),
    ...Object.entries(named?.called ?? {}).map(([name, source]) => script(name, source)),
    step("push"),
  ]);
  const service = (name: string, provides: NonNullable<Program.Declaration["provides"]>) => {
    const declaration = Program.make(name, {
      ...blank,
      events: { told: Schema.Struct({}) },
      provides,
    });
    const implementation = Program.implement(declaration, { inputs: { go: () => Effect.void } });
    return {
      declaration,
      program: Result.getOrThrow(Program.bind({ declaration, implementation })),
    };
  };
  const kinds = {
    listener: { ...service("listener", ages ? [watch, maxAge] : [watch]), version: version(7) },
    other: { ...service("other", []), version: version(8) },
    urgent: { ...service("urgent", [maxAge]), version: version(9) },
  };
  const { declaration: listener } = kinds.listener;
  const actor = {
    declaration: listener,
    registration: "listener",
    version: version(7),
    room: "public",
  };
  const actors = new Map(named?.roles.map((role) => [role, actor]));
  const plans = new Map<string, Effect.Success<ReturnType<typeof Script.prepare>>>();
  for (const name of ["task", ...(named ? ["named"] : [])])
    plans.set(
      name,
      yield* Script.prepare(pack, root, name, actors).pipe(Effect.provideService(Tree, tree)),
    );
  const programs = [
    ...[...plans.values()].flatMap((plan) => plan.programs),
    kinds.listener.program,
    kinds.other.program,
    kinds.urgent.program,
  ] as readonly Program.Any[];
  const versions = new Map<Program.Any, string>([
    ...[...plans.values()].flatMap((plan) => [...plan.versions]),
    [kinds.listener.program, kinds.listener.version],
    [kinds.other.program, kinds.other.version],
    [kinds.urgent.program, kinds.urgent.version],
  ]);
  const f = yield* fixture(draw, [...programs, shared.program], undefined, undefined, ages);
  for (const change of pack.changes) yield* f.change(change);
  const place = { project: f.project, place: f.computer };
  const computer = { _tag: "project", ...place } as const;
  const top = id();
  const raw = Context.make(Ledger, f.ledger);
  const { runner } = yield* stamped(raw, [f.guest]);
  const rooms = roomHost({ computer, programs, versions }, runner, top, raw);
  const { sendDoor, tree: sources } = yield* f.bind([f.guest]);
  const p = commands(runner, place, [f.guest], rooms.programs, top, raw, rooms);
  /** The same commands on a host whose prompt does not check a start, as one that saved it before this check existed. */
  const unchecked = commands(runner, place, [f.guest], rooms.programs, top, raw, {
    ...rooms,
    matches: (...of) => {
      const found = rooms.matches(...of);
      return found?.script
        ? { ...found, script: { ...found.script, check: () => Result.void } }
        : found;
    },
  });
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
  const prompt = (actors: Readonly<Record<string, Binding>>, host = p) =>
    run(
      host
        .fabsh({
          packs: new Map([["sample", pack]]),
          script: ({ name }) => Effect.succeed(plans.get(name)!.declaration),
          top: (name) => actors[name],
        })
        .prompt("/public"),
    );
  const sends = read(f.ledger);
  /** End a running service. */
  const stop = (name: typeof Process.Name.Type) =>
    registry.terminateChild(name, {
      root: top,
      caller: { name: "root", pid: Process.Pid.make("root") },
      id: "stop-" + name,
    });
  /** Wait for the first entry of a stream. */
  const appended = Effect.fnUntraced(function* (stream: string) {
    while ((yield* read(f.ledger, stream)).length === 0)
      yield* f.ledger.wait(stream, Revision.make(0));
  });
  return { ...f, root: top, role, run, p, unchecked, prompt, serve, sends, appended, stop };
});
export const line = (role: string, actor: string, program = "task") =>
  `${program} with { ${role}: @${actor} } as job`;
