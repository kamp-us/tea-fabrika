import type { Sender } from "@kalfa/identity";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Journal, Process, Program, Tool } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Exit, Layer, Option, Schema, Scope } from "effect";

import { contextOf } from "./Given.ts";
import { copy, delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import type { Installation } from "./StartFile.ts";
import { file, joined, name } from "./Startup.test-support.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { fixture } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";
import type { ProgramVersion } from "./version.ts";
import { installation } from "./Versions.ts";
import { stamped } from "./Writers.ts";

type Host = StartupHost["Service"];
type Id = typeof Process.Id.Type;
export type Job = { readonly name: typeof Process.Name.Type; readonly id: Id };

/** One member, who sends on a ledger that stamps only them. */
export const member = Effect.fnUntraced(function* (
  host: Pick<Host, "computer" | "root">,
  raw: Context.Context<Ledger>,
  who: Sender,
  programs: readonly Program.Any[],
) {
  const { place, project } = host.computer;
  const { runner, client } = yield* stamped(raw, [who]);
  const own = commands(runner, { place, project }, [who], programs, host.root, raw);
  const send = (to: Job & { readonly room: string }, key: string, body: Schema.Json) =>
    own
      .submit({ name: to.name, id: to.id, room: to.room, computer: place }, delivery(key), body)
      .pipe(Effect.provideService(SendDoor, SendDoor.bound(project, place, [who])));
  return { ...own, who, runner, client, send };
});
export type Member = Effect.Success<ReturnType<typeof member>>;

/** This host has no service of its own. Its programs get what their declarations name, from the start file alone. */
const nothing = { installer: Context.empty(), host: Context.empty() };

/** Opens the project's startup on the real registry and the real guard. */
export const opened = Effect.fnUntraced(function* (
  host: Omit<Host, "registry" | "available" | "authorize">,
  person: Member,
  extra: ReadonlyMap<Program.Any, string> = new Map(),
) {
  const { computer, root } = host;
  let guard: ProcessLedger.InstallationGuard | undefined;
  const startup = yield* openStartup.pipe(
    Effect.provideService(
      StartupHost,
      StartupHost.of({
        ...host,
        available: () => true,
        authorize: () => true,
        registry: Effect.fnUntraced(function* (given) {
          guard = yield* given.guard;
          const saved = yield* Layer.build(
            Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
              Layer.provide(Layer.succeed(RemoteLedger, given.runner)),
            ),
          );
          const runtime = Context.add(saved, Scope.Scope, yield* Effect.scope);
          const programs = [...given.programs, ...extra.keys()];
          const versions = new Map([...given.versions, ...extra]);
          return yield* ProcessLedger.recoverOn(given.runner, {
            programs,
            versions,
            root,
            place: computer.place,
            sendFrom: person.sendFrom,
            guard,
            installation: {
              ...(extra.size ? installation(programs, versions) : given.installation),
              contextOf: contextOf(nothing, Context.empty(), given.checked),
            },
          }).pipe(Effect.provideContext(runtime));
        }),
      }),
    ),
  );
  if (!guard) return yield* Effect.die(new Error("the registry has no guard"));
  return { ...startup, guard };
});

/** Real time, for work whose crypto the test clock does not move. */
const real = (millis: number) =>
  Effect.promise(() => new Promise<void>((done) => setTimeout(done, millis)));
/** Long enough on stand-ins for everything that can go on by itself. */
export const quiet = real(50);
/** Waits for something that should happen by itself. What did not come is the next expectation's to say. */
export const until = <E, R>(done: Effect.Effect<boolean, E, R>) =>
  Effect.gen(function* () {
    for (let left = 600; left > 0 && !(yield* done); left--) yield* real(5);
  });
/** What an Effect answers by itself, or none while it waits for something else to happen. */
export const settled = <A, E, R>(work: Effect.Effect<A, E, R>, patience = 3000) =>
  Effect.raceFirst(Effect.asSome(work), Effect.as(real(patience), Option.none<A>()));

const quick = Tool.make("quick", {
  parameters: Schema.Struct({}),
  success: Schema.Int,
  execute: () => Effect.succeed(1),
});
const kid = Program.make("kid").pipe(Program.inputs(Schema.Int, () => Effect.void));
export const actor = "/etc/tools/actor";
/** The room of that path, by its id. */
export const room = "tools";
/** What the program can do in one step, named as a message or an argument asks for it. */
export const Act = Schema.Literals([
  "nothing",
  "timer",
  "tool",
  "poll",
  "defer",
  "emit",
  "send",
  "child",
  "crash",
  "again",
]);
export type Act = typeof Act.Type;

/** One program that does one act in its own timer's step, and the act a message names in that message's step. */
const acting = (log: string[], state: { hold: Effect.Effect<void>; person?: Member }) => {
  const later = Tool.deferred("later", {
    parameters: Schema.Int,
    success: Schema.Int,
    error: Schema.String,
    execute: Effect.fnUntraced(function* (_n, _key, token) {
      log.push("handed off");
      yield* state.hold;
      const step = yield* Effect.serviceOption(Program.Step);
      const from = state.person;
      if (!from || Option.isNone(step) || step.value.id.startsWith("timer:")) return;
      const asked = { _tag: "go", data: "defer" };
      const bound = yield* Effect.orDie(from.bind(actor, version(1), step.value.id, asked));
      const answer = Schema.decodeUnknownSync(Schema.Json)({
        _tag: "@later",
        data: Tool.succeed(token, 1),
      });
      // The answer comes back as mail, after the step that asked has ended.
      yield* Effect.forkDetach(bound.answer("answer:" + token.id, answer));
    }),
  });
  let polls = 0;
  let crashed = false;
  const poll = Tool.make("poll", {
    parameters: Schema.Struct({}),
    success: Schema.Int,
    execute: () =>
      Program.retryWhile(
        () => Effect.sync(() => polls++),
        (count): count is 0 => count === 0,
      ),
  });
  const declaration = Program.make("actor", {
    args: { act: Act },
    inputs: {
      go: Act.annotate({ actions: [] }),
      "@later": later.answer.annotate({ actions: [] }),
    },
    events: { told: Schema.Int },
    outputs: {},
    startup: { actions: ["work"] },
    needs: [],
  });
  // A declared program has no need for the registry to name, but its step runs beside one.
  const beside = <A, E>(work: Effect.Effect<A, E, Process | Journal>) =>
    Effect.contextWith((context: Context.Context<never>) =>
      work.pipe(
        Effect.provideService(Process, Context.getUnsafe(context, Process)),
        Effect.provideService(Journal, Context.getUnsafe(context, Journal)),
      ),
    );
  const acts = {
    nothing: Effect.void,
    crash: Effect.die(new Error("crash")),
    again: quick({}),
    timer: Process.startTimer("1 second"),
    tool: quick({}),
    poll: poll({}),
    defer: later(1),
    emit: Program.emit(declaration, "told", 1),
    send: beside(Process.send(name("target"), { _tag: "go", data: "nothing" })),
    child: beside(
      Process.startChild({
        program: kid,
        name: name("kid"),
        room: "etc",
        version: version(2),
      }),
    ),
  };
  const perform = Effect.fnUntraced(function* (act: Act, from: string) {
    if (act === "again" && !crashed) {
      crashed = true;
      return yield* Effect.die(new Error("crash"));
    }
    if (act === "crash") return yield* acts.crash;
    const work: Effect.Effect<unknown, unknown, Effect.Services<(typeof acts)[Act]>> = acts[act];
    const done = yield* Effect.exit(work);
    const refused = Exit.isFailure(done) || (act === "child" && Schema.is(NotStarted)(done.value));
    log.push(from + " " + act + (refused ? ": refused" : ": done"));
  });
  const implementation = Program.implement(declaration, {
    init: () => Effect.asVoid(Process.startTimer("1 second")),
    inputs: {
      go: (act) => perform(act, "message"),
      "@later": () =>
        Effect.sync(() => {
          log.push("answered");
        }),
    },
    timeout: (_timeout, { args }) => perform(args.act, "timer"),
  });
  return { declaration, implementation };
};
const NotStarted = Schema.TaggedStruct("not_started", { reason: Schema.Json });

/** A project with two members and one start-file program, on stand-ins. The guest may use the room until `out`. */
export const lab = Effect.fnUntraced(function* (
  draw: Parameters<typeof fixture>[0],
  restarts: readonly number[] = [],
) {
  const log: string[] = [];
  const denied = new Set<string>();
  // `cut` is a host that stops before it saves this step of a start.
  const state: Parameters<typeof acting>[1] & { cut?: "starting" | "confirmed" } = {
    hold: Effect.void,
  };
  const program = acting(log, state);
  /** What a host has installed: the program at one version, in one room of that path, or no program at all. */
  const prepare = (at?: { readonly version: ProgramVersion; readonly room: string }) =>
    prepareStartup({
      packs: [],
      restart: ProcessLedger.restartAfter(restarts),
      changes: at
        ? [
            {
              _tag: "added",
              parent: "etc",
              entry: { kind: "room", name: "tools", id: at.room },
              access: "inherited",
            },
            {
              _tag: "added",
              parent: at.room,
              entry: { kind: "program", name: "actor", id: at.version },
            },
          ]
        : [],
      direct: at
        ? [{ ...at, path: actor, load: Effect.succeed({ ...program, version: at.version }) }]
        : [],
    });
  const installation = yield* prepare({ version: version(1), room });
  const extra = new Map<Program.Any, string>([[kid, version(2)]]);
  const f = yield* fixture(draw);
  yield* f.setup("etc");
  yield* f.add("etc", room, "tools");
  yield* f.grant("etc", "user", f.me);
  yield* f.grant("etc", "user", f.them);
  const root = id();
  const computer = { _tag: "project" as const, project: f.project, place: f.computer };
  const programs = [...installation.programs, kid];
  const raw = yield* joined(programs, f.ledger);
  const ledger = Context.get(raw, Ledger);
  const revoke = Effect.andThen(f.revoke, copy(f.ledger, ledger));
  const guest = yield* member({ computer, root }, raw, f.guest, programs);
  const owner = yield* member({ computer, root }, raw, f.host, programs);
  state.person = guest;
  /** Opens the project on this installation, with programs of an earlier one beside it. */
  const openOn = (installed: Installation, kept: ReadonlyMap<Program.Any, string> = new Map()) =>
    opened(
      {
        computer,
        root,
        installation: installed,
        ledger: Ledger.of({
          ...ledger,
          append: (stream, entry, value, options) =>
            state.cut === "starting" && value.type === state.cut
              ? Effect.die(new Error("host cut"))
              : ledger.append(stream, entry, value, options),
          transaction: (step) =>
            ledger.transaction((tx) =>
              step({
                ...tx,
                append: (stream, entry, value) => {
                  if (state.cut === "confirmed" && value.type === state.cut)
                    throw new Error("host cut");
                  return tx.append(stream, entry, value);
                },
              }),
            ),
        }),
        contracts: new Map(),
        supply: () => undefined,
        grants: (_tx, _project, path) => !denied.has(path),
      },
      guest,
      new Map([...extra, ...kept]),
    );
  const open = openOn(installation);
  /** Starts the lines through a deploy, and says which one never started. */
  const deploy = Effect.fnUntraced(function* (
    p: Effect.Success<typeof open>,
    request: string,
    lines: Readonly<Record<string, Act>>,
  ) {
    const source = Object.entries(lines).map(
      ([alias, act]) => `summon actor --act ${act} as ${alias}`,
    );
    const reports = yield* settled(
      p.deploy(file(request, ["from ./tools use actor", ...source].join("\n"))),
    );
    if (Option.isNone(reports)) return yield* Effect.die(new Error("a start never answered"));
    return new Map(reports.value.map((r) => [r.name, r.actual] as const));
  });
  const rows = (stream: string) => read(ledger, stream);
  /** Lets the log grow to this many lines by itself. */
  const logged = (lines: number) => until(Effect.sync(() => log.length >= lines));
  return {
    ...f,
    ledger,
    revoke,
    guest,
    owner,
    log,
    denied,
    state,
    computer,
    root,
    open,
    openOn,
    prepare,
    deploy,
    rows,
    logged,
    installation,
  };
});
