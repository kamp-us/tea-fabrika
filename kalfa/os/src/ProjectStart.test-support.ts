// One project with rooms and a start file on one Ledger: the rooms' own recovery and guard, real membership and the
// real start-up. `node.ts` joins the two in the same way over SQLite, which ProjectStart.integration.test.ts runs.
import type { Sender } from "@kalfa/identity";
import { defaults, EntryId, Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Journal, Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  type Array as Arrays,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";

import { contextOf } from "./Given.ts";
import { SendDoor } from "./index.ts";
import { copy, delivery } from "./node.test-support.ts";
import { build, native, version } from "./Pack.test-support.ts";
import { start } from "./Project.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { prepareStartup } from "./StartFile.ts";
import { fixture } from "./Tree.test-support.ts";
import { installation as installed } from "./Versions.ts";
import { rules, stamped } from "./Writers.ts";

export const depth = { arbitrary: { runs: runsFor({ fast: 6, full: 30 }) } };
const Kind = Schema.Literals(["file", "room", "both"]);
/** Where each program is used. Every draw has all three kinds, in a drawn order, and sometimes one twice. */
export const kinds = {
  shift: Arbitrary.schema(Schema.Literals([0, 1, 2])),
  more: Arbitrary.schema(Schema.Array(Kind).check(Schema.isMaxLength(1))),
};
export const placesOf = (shift: number, more: readonly (typeof Kind.Type)[]) => {
  const all = Kind.literals;
  const places = [...all.slice(shift), ...all.slice(0, shift), ...more];
  const names = ["ci", "board", "notes", "last"].slice(0, places.length);
  return {
    names,
    places,
    lines: names
      .filter((_, i) => places[i] !== "room")
      .map((name) => "summon " + name + " as " + name),
  };
};
export const nameOf = Process.Name.make;
const packed = "/packs/sample/";
const Work = Schema.Struct({ n: Schema.Int });

/** What a program does without being asked. */
export const acts = ["send", "child", "follow", "output"] as const;
/** Its init, a timer its init sets, or a timer that an earlier host saved without anybody behind it. */
export const causes = ["init", "timer", "saved timer"] as const;
interface Own {
  readonly what: (typeof acts)[number];
  /** Its timer sets the next one, so it goes on acting for as long as the project is open. */
  readonly repeats?: boolean;
  readonly by: (typeof causes)[number];
  readonly peer: typeof Process.Name.Type;
  readonly child: typeof Process.Name.Type;
}

const contractOf = (role: string) => ({
  role,
  operation: "check",
  path: [],
  version: "1",
  input: Schema.Int,
  answer: Schema.Void,
  events: {},
});
type Contract = ReturnType<typeof contractOf>;
interface Provided {
  readonly contract: Contract;
  readonly call: (n: number) => Effect.Effect<void>;
}
interface Answers {
  readonly Answers: unique symbol;
}
const First = Context.Service<Answers, Provided>("test/start/First");
const Second = Context.Service<Answers, Provided>("test/start/Second");
/** Two needs a program can have. */
export const needs = [
  { service: First, contract: contractOf("ci") },
  { service: Second, contract: contractOf("board") },
] as const;
type Need = (typeof needs)[number];

type Id = typeof Process.Id.Type;
/** What the programs did, across every open. */
interface Seen {
  readonly inits: string[];
  /** Each use of a need: who answered it, the role, the process that asked and its number. */
  readonly calls: Array<{ by: string; role: string; process: Id | undefined; n: number }>;
  readonly work: Array<{ process: Id | undefined; n: number; metadata: Program.Metadata }>;
  readonly own: string[];
  /** Which process did each of those acts. */
  readonly by: Array<Id | undefined>;
}

const outcome = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit) ? JSON.stringify(exit.value ?? null) : "failed";
const common = { args: {}, events: {}, startup: { actions: [] }, needs: [] };

/** The files of one pack. Only the first of `names` has the drawn needs and acts on its own. */
const files = (
  seen: Seen,
  names: readonly string[],
  mine: readonly Need[] = [],
  own?: Own,
  apart = false,
  work: (n: number, build: number) => Effect.Effect<unknown, never, Process> = () => Effect.void,
  build = 0,
) => {
  const installed: { leaf?: Program.Any } = {};
  const act = Effect.gen(function* () {
    if (!own) return;
    const context = yield* Effect.context<never>();
    const process = Option.getOrThrow(Context.getOption(context, Process));
    const journal = Option.getOrThrow(Context.getOption(context, Journal));
    const inStep = Option.isSome(Context.getOption(context, Program.Step));
    const message = { _tag: "work", data: { n: -1 } };
    const run = Effect.gen(function* () {
      if (own.what === "output") return;
      if (own.what === "send")
        return yield* inStep
          ? Process.send(own.peer, message)
          : process.send(own.peer, message, { id: "own" });
      if (own.what === "child") {
        const child = {
          name: own.child,
          program: installed.leaf!,
          version: version(90),
          room: "public",
        };
        const answer = yield* inStep
          ? Process.startChild(child)
          : process.startChild(child, { id: "own" });
        return answer._tag;
      }
      const target = Option.getOrThrow(yield* process.whereis(own.peer)).id!;
      const follow = yield* Effect.orDie(
        Effect.fromOption(Context.getOption(context, Program.Follow)),
      );
      const request = { id: delivery("own"), target, name: own.peer };
      return (yield* follow.call({ _tag: "open", ...request }))._tag;
    }).pipe(Effect.provideService(Process, process), Effect.provideService(Journal, journal));
    const answer = outcome(yield* Effect.exit(run));
    seen.by.push(yield* ProcessLedger.Recipient);
    seen.own.push(answer);
  });
  const leafDeclaration = Program.make("leaf", { ...common, inputs: {}, outputs: {} });
  const leaf = {
    declaration: leafDeclaration,
    implementation: Program.implement(leafDeclaration, {
      init: () =>
        Effect.sync(() => {
          seen.inits.push("leaf");
        }),
      inputs: {},
    }),
  };
  const made = names.map((name, index) => {
    const declaration = Program.make(name, {
      ...common,
      inputs: { work: Work.annotate({ actions: [] }) },
      outputs: { seen: Schema.Int },
      needs:
        index === 0
          ? [
              ...mine,
              ...(own?.what === "follow"
                ? [{ service: Program.Follow, contract: Program.Follow.contract }]
                : []),
            ]
          : apart
            ? mine.map((need) => ({ ...need, contract: { ...need.contract, version: "2" } }))
            : [],
    });
    const acting = index === 0 && own;
    const handlers = {
      outputs: () => Effect.succeed({ seen: index }),
      inputs: {
        work: ({ n }: typeof Work.Type) =>
          Effect.gen(function* () {
            const process = yield* ProcessLedger.Recipient;
            seen.work.push({ process, n, metadata: (yield* Program.Step).metadata });
            if (index === 0 || apart) for (const need of mine) yield* (yield* need.service).call(n);
            if (index !== 0) return;
            // The host gives each step both of these. The declared services do not name them.
            const context = yield* Effect.context<never>();
            yield* work(n, build).pipe(
              Effect.provideService(
                Process,
                Option.getOrThrow(Context.getOption(context, Process)),
              ),
            );
          }),
      },
    };
    const began = Effect.sync(() => {
      seen.inits.push(name);
    });
    const implementation =
      acting && acting.by !== "init"
        ? Program.implement(declaration, {
            ...handlers,
            init: () => Effect.andThen(began, Effect.asVoid(Process.startTimer(10))),
            timeout: () =>
              own.repeats ? Effect.andThen(act, Effect.asVoid(Process.startTimer(10))) : act,
          })
        : Program.implement(declaration, {
            ...handlers,
            init: () => (acting ? Effect.andThen(began, act) : began),
          });
    return native(name, { declaration, implementation }, version(build * 100 + index + 1));
  });
  return { files: [...made, native("leaf", leaf, version(build * 100 + 90))], installed };
};

type Draw = Parameters<typeof fixture>[0];
export const lab = Effect.fnUntraced(function* (
  draw: Draw,
  options: {
    readonly names: readonly string[];
    readonly needs?: readonly Need[];
    /** The roles the project itself answers. */
    readonly supplied?: readonly string[];
    readonly own?: Own;
    /** The processes that answer a need when a line names them. */
    readonly serving?: readonly string[];
    /** The other programs have the same needs under another version of each contract. */
    readonly apart?: boolean;
    /** Only the project's owner may use the programs' room. */
    readonly limited?: boolean;
    /** The pack's files, in place of the ones made here. */
    readonly pack?: Parameters<typeof build>[0];
    /** A later build of the pack, which the project can move its services to. */
    readonly later?: Parameters<typeof build>[0];
    /** Programs of the host itself, beside the pack's, with their versions. */
    readonly programs?: ReadonlyMap<Program.Any, string>;
    /** What the host's installer returned. */
    readonly installer?: Context.Context<never>;
    /** What a host adds of its own that a declaration may name. */
    readonly inspector?: Context.Context<never>;
    /** What the first program does with each message, beside the rest. `build` says which installed build did it. */
    readonly work?: (n: number, build: number) => Effect.Effect<unknown, never, Process>;
  },
) {
  const seen: Seen = { inits: [], calls: [], work: [], own: [], by: [] };
  const mine = options.needs ?? [];
  const made = files(seen, options.names, mine, options.own, options.apart, options.work);
  const prepare = (one: Effect.Success<ReturnType<typeof build>>) =>
    prepareStartup({
      packs: [one],
      changes: [],
      direct: [],
      restart: ProcessLedger.restartAfter([0, 0]),
    });
  const pack = yield* build(options.pack ?? made.files);
  const present = yield* prepare(pack);
  const [first] = present.entries.values();
  made.installed.leaf = (present.entries.get(packed + "leaf") ?? first)!.program;
  /** A host with a second, newer build of the pack beside this one, or with the newer one alone. */
  const newer = Effect.fnUntraced(function* (both: boolean) {
    const again = files(seen, options.names, mine, options.own, options.apart, options.work, 1);
    const next = yield* prepare(yield* build(again.files));
    again.installed.leaf = next.entries.get(packed + "leaf")!.program;
    return both
      ? {
          ...next,
          programs: [...next.programs, ...present.programs],
          versions: new Map([...next.versions, ...present.versions]),
        }
      : next;
  });
  const packs = new Map([["sample", present.packs[0]!]]);
  const replacements = options.later
    ? [...(yield* prepare(yield* build(options.later))).entries.values()]
    : [];
  const versions = new Map<Program.Any, string>([
    ...present.versions,
    ...replacements.map((entry) => [entry.program, entry.version] as const),
    ...(options.programs ?? []),
  ]);
  const all = [...versions.keys(), shared.program];
  const later = new Set(replacements.map((entry) => entry.program));
  const f = yield* fixture(
    draw,
    all.filter((program) => !later.has(program)),
  );
  for (const change of pack.changes)
    yield* f.change(
      options.limited && change.entry.kind === "room" ? { ...change, access: "own" } : change,
    );
  const { room } = first!.source;
  if (options.limited) yield* f.setup(room);
  // A project host opens a Ledger that holds its members already, with its own writing rules alone.
  const admitted = rules(
    all,
    undefined,
    later.size
      ? installed(all, new Map(versions).set(shared.program, shared.version)).resolve
      : undefined,
  );
  /** A new Ledger with the first writes of `source`, up to and with `last`: what a cut there leaves. */
  const cut = Effect.fnUntraced(function* (source: Ledger["Service"], last?: number) {
    const base = yield* Layer.build(
      Memory.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer)),
    );
    const ledger = Context.get(base, Ledger);
    admitted.install(ledger);
    yield* copy(source, ledger, last);
    return ledger;
  });
  const ledger = yield* cut(f.ledger);
  const root = id();
  const computer = { _tag: "project", project: f.project, place: f.computer } as const;
  const state = { available: true };
  const provider = (by: string, role: string) => ({
    call: (input: unknown) =>
      Effect.gen(function* () {
        const n = Schema.decodeUnknownSync(Schema.Int)(input);
        const process = yield* ProcessLedger.Recipient;
        seen.calls.push({ by, role, process, n });
      }),
  });
  const supplies = mine
    .filter(({ contract }) => options.supplied?.includes(contract.role))
    .reduce(
      (context, { service, contract }) =>
        Context.add(context, service, { ...provider("project", contract.role), contract }),
      Context.empty() as Context.Context<never>,
    );
  const open = Effect.fnUntraced(function* (
    opener: Arrays.NonEmptyReadonlyArray<Sender> = [f.guest],
    source = ledger,
    /** Open as a host without the rooms' guard would, which saves a timer with nobody behind it. */
    unguarded = false,
    installation: typeof present = present,
  ) {
    const held = installation === present ? versions : installation.versions;
    const raw = Context.make(Ledger, source);
    const { runner } = yield* stamped(raw, opener);
    const rooms = roomHost(
      {
        build: undefined,
        computer: { place: f.computer, project: f.project },
        programs: [...held.keys()],
        versions: held,
      },
      runner,
      root,
      raw,
    );
    const connect = Effect.fnUntraced(function* (senders: Arrays.NonEmptyReadonlyArray<Sender>) {
      const { runner } = yield* stamped(raw, senders);
      const place = { project: f.project, place: f.computer };
      const p = commands(
        runner,
        place,
        senders,
        rooms.programs,
        root,
        raw,
        rooms,
        rooms.executable,
      );
      const { sendDoor } = yield* f.bind(senders, source);
      const allow = Effect.provideService(SendDoor, sendDoor);
      const line = Effect.fnUntraced(function* (text: string, key: string) {
        const prompt = yield* p.fabsh({ packs }).prompt("/public").pipe(allow);
        for (const name of options.names)
          yield* prompt.line("from /packs/sample use " + name).pipe(allow);
        return yield* prompt.line(text, delivery(key)).pipe(allow);
      });
      const work = (
        to: { name: typeof Process.Name.Type; id: Id; room: string },
        n: number,
        key = "work" + n,
      ) =>
        p
          .submit(
            { name: to.name, id: to.id, room: to.room, computer: f.computer },
            delivery(key),
            { _tag: "work", data: { n } },
          )
          .pipe(allow);
      return { p, line, work };
    });
    const caller = yield* connect(opener);
    const provided = yield* Layer.build(
      Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
        Layer.provide(Layer.succeed(RemoteLedger, runner)),
      ),
    );
    const supply = {
      installer: Context.merge(supplies, options.installer ?? Context.empty()),
      host: Context.add(
        options.inspector ?? Context.empty(),
        Program.Follow,
        caller.p.observer,
      ) as Context.Context<never>,
    };
    const services = Context.mergeAll(supply.installer, supply.host, provided).pipe(
      Context.add(Scope.Scope, yield* Effect.scope),
    );
    /** What the first program is given by its declaration. */
    let given = Context.empty() as Context.Context<never>;
    const startup = yield* start(
      { installation },
      {
        build: { registration: "/bin/runner", version: version(91) },
        computer,
        root,
        ledger: source,
        services,
        replacements,
        contracts: new Map(
          options.serving ? mine.map(({ service, contract }) => [service.key, contract]) : [],
        ),
        available: () => state.available,
        authorize: () => true,
        grants: (_, project, path, actions) =>
          project === f.project && (path === "root" ? actions.join() === "start" : !actions.length),
        supply: (choice, contract) => {
          const bound = choice.bindings.find(({ role }) => role === contract.role);
          return bound && options.serving?.includes(bound.name)
            ? { ...provider(bound.id, contract.role), contract }
            : undefined;
        },
        catalog: rooms.installed,
        registry: ({ runner, checked, starts, installation: catalog }) => {
          given = checked.get(installation.entries.get(packed + options.names[0]!)!.program)!;
          return (
            unguarded
              ? ProcessLedger.recoverOn(runner, {
                  place: f.computer,
                  programs: all,
                  versions: new Map([
                    ...installation.versions,
                    [shared.program, shared.version] as const,
                  ]),
                  root,
                  installation: {
                    ...catalog,
                    contextOf: contextOf(supply, Context.empty(), checked),
                  },
                })
              : rooms.recover(caller.p.sendFrom, caller.p.scripts, supply, {
                  runner,
                  starts,
                  installation: catalog,
                  checked,
                })
          ).pipe(Effect.provideContext(services));
        },
      },
    );
    const stop = (target: { name: typeof Process.Name.Type; id: Id }) =>
      startup.registry.terminateChild(target, {
        root,
        id: "stop" + target.id,
        caller: { name: "root", pid: Process.Pid.make("caller") },
      });
    /** One started room job of the program, by the name the line gave it. */
    const job = Effect.fnUntraced(function* (
      program: string,
      alias: string,
      by: Arrays.NonEmptyReadonlyArray<Sender> = opener,
      person: typeof caller = caller,
    ) {
      const reply = yield* person.line(program + " as " + alias, alias);
      if (reply._tag !== "accepted") return yield* Effect.die(reply);
      const sent = (yield* f
        .bind(by, source)
        .pipe(
          Effect.flatMap(({ sendDoor }) =>
            Effect.provideService(person.p.find(), SendDoor, sendDoor),
          ),
        )).find((row) => row.decision._tag === "accepted" && row.decision.entry === reply.entry)!;
      const { sendDoor } = yield* f.bind(by, source);
      const step = yield* Effect.repeat(
        person.p.step(sent.send).pipe(Effect.provideService(SendDoor, sendDoor)),
        { until: (value) => !!value },
      );
      if (step?.result._tag !== "started") return yield* Effect.die(step);
      return step.result.to;
    });
    return { ...startup, ...caller, connect, rooms, job, stop, given: () => given };
  });
  /** A start file that names each program once more: `lines` are its summon lines. */
  const file = (request: string, lines: readonly string[]) => ({
    request: EntryId.make(request),
    deploy: request,
    source: ["from /packs/sample use " + [...options.names, "leaf"].join(", "), ...lines].join(
      "\n",
    ),
  });
  const rowsOf = (name: string, source = ledger) =>
    read(source, ProcessLedger.streamOf(nameOf(name)));
  /** Every row, in the order of the writes. */
  const history = Effect.fnUntraced(function* (source: Ledger["Service"]) {
    const rows = [];
    for (const stream of yield* Stream.runCollect(source.streams("")))
      rows.push(...(yield* read(source, stream)));
    return rows.sort((a, b) => a.position - b.position);
  });
  return {
    ...f,
    /** Where the fixture writes who may do what. `ledger` is a copy of it as the lab was made. */
    members: f.ledger,
    membership: f.members,
    admitted,
    ledger,
    history,
    cut,
    room,
    installation: present,
    replacements,
    newer,
    seen,
    state,
    open,
    file,
    rowsOf,
    root,
    packs,
  };
});
/** What a reported line is now, by the name the line gave it. */
export const statuses = (
  reports: Effect.Success<ReturnType<Effect.Success<ReturnType<typeof start>>["deploy"]>>,
) => new Map(reports.flatMap((r) => (r.name ? [[r.name, r] as const] : [])));
