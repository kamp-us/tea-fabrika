import type { ScriptFile } from "@kalfa/fabsh";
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
import { Script, SendDoor } from "./index.ts";
import { copy, delivery } from "./node.test-support.ts";
import { build, native, script, version } from "./Pack.test-support.ts";
import { start } from "./Project.ts";
import { roomHost, shared } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { type Installation, prepareStartup } from "./StartFile.ts";
import { fixture } from "./Tree.test-support.ts";
import { Tree } from "./Tree.ts";
import { installation as installationOf } from "./Versions.ts";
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
type DoesWork = (n: number, build: number) => Effect.Effect<unknown, never, Process>;
const common = { args: {}, events: {}, startup: { actions: [] }, needs: [] };

/** The files of one pack. Only the first of `names` acts on its own, and it has the drawn needs unless `asks` names another. */
const files = (
  seen: Seen,
  names: readonly string[],
  mine: readonly Need[] = [],
  own?: Own,
  apart = false,
  {
    changed = [],
    asks = names[0],
    work = () => Effect.void,
    first = Effect.void,
    serve = false,
    build = 0,
  }: {
    /** The programs that have another version in this build. */
    readonly changed?: readonly string[];
    readonly asks?: string | undefined;
    readonly work?: DoesWork | undefined;
    readonly first?: Effect.Effect<void> | undefined;
    /** The other programs say that they answer the needs, which a script checks before it takes one. */
    readonly serve?: boolean;
    readonly build?: number;
  } = {},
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
      ...(serve && name !== asks && { provides: mine.map(({ contract }) => contract) }),
      needs:
        name === asks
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
            if (name === asks || apart)
              for (const need of mine) yield* (yield* need.service).call(n);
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
    const began = Effect.andThen(
      Effect.sync(() => {
        seen.inits.push(name);
      }),
      name === asks ? first : Effect.void,
    );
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
    return native(
      name,
      { declaration, implementation },
      version(build * 100 + index + (changed.includes(name) ? 41 : 1)),
    );
  });
  return { files: [...made, native("leaf", leaf, version(build * 100 + 90))], installed };
};

type Draw = Parameters<typeof fixture>[0];
export const lab = Effect.fnUntraced(function* (
  draw: Draw,
  options: {
    readonly names: readonly string[];
    readonly needs?: readonly Need[];
    /** The program that has those needs, when it is not the first one. */
    readonly asks?: string;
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
    readonly later?: ReturnType<typeof native>[];
    /** Programs of the host itself, beside the pack's, with their versions. */
    readonly programs?: ReadonlyMap<Program.Any, string>;
    /** What the host's installer returned. */
    readonly installer?: Context.Context<never>;
    /** What a host adds of its own that a declaration may name. */
    readonly inspector?: Context.Context<never>;
    /** A script of this name beside them. Its one step runs the first program. */
    readonly script?: string;
    /** That script's lines, in place of the one step. */
    readonly lines?: string;
    /** The program of the pack that the project names for each role a script uses itself. */
    readonly actors?: Readonly<Record<string, string>>;
    /** What the first program does with each message, beside the rest. `build` says which installed build did it. */
    readonly work?: DoesWork;
    /** What the program with the needs does first in its init. */
    readonly first?: Effect.Effect<void>;
  },
) {
  const seen: Seen = { inits: [], calls: [], work: [], own: [], by: [] };
  const mine = options.needs ?? [];
  /** The files of one build, and what this lab asks of them all. */
  const filesOf = (
    build: { readonly changed?: readonly string[]; readonly build?: number } = {},
    names = options.names,
  ) =>
    files(seen, names, mine, options.own, options.apart, {
      asks: options.asks,
      work: options.work,
      first: options.first,
      serve: options.script !== undefined,
      ...build,
    });
  const made = filesOf();
  /** One build of this kalfa: its pack, and what it installs. */
  const built = Effect.fnUntraced(function* (made: Parameters<typeof build>[0]) {
    const text =
      options.lines ?? "from . use " + options.names[0] + "\n" + options.names[0] + " as step";
    const pack = yield* build([...made, ...(options.script ? [script(options.script, text)] : [])]);
    const plan = Effect.fnUntraced(function* (name: string) {
      const f = yield* fixture(draw);
      for (const change of pack.changes) yield* f.change(change);
      const tree = yield* f.browser();
      return yield* Effect.gen(function* () {
        const actors: ScriptFile["actors"] = new Map(
          yield* Effect.forEach(Object.entries(options.actors ?? {}), ([role, program]) =>
            Effect.gen(function* () {
              const selected = yield* pack.inspect("/packs/sample", program);
              const { name, version, declaration } = yield* pack.resolve(selected);
              const actor = { registration: name, version, room: selected.room, declaration };
              return [role, actor] as const;
            }),
          ),
        );
        return yield* Script.prepare(pack, "/packs/sample", name, actors);
      }).pipe(Effect.provideService(Tree, tree));
    });
    const installation: Installation = yield* prepareStartup({
      packs: [pack],
      changes: [],
      direct: [],
      restart: ProcessLedger.restartAfter([0, 0]),
      ...(options.script && {
        script: ({ path }) => Effect.orDie(Effect.scoped(plan(path.slice(packed.length)))),
      }),
    });
    return { pack, installation };
  });
  const { pack, installation } = yield* built(options.pack ?? made.files);
  const [first] = installation.entries.values();
  made.installed.leaf = (installation.entries.get(packed + "leaf") ?? first)!.program;
  /** A host with a second, newer build of the pack beside this one, or with the newer one alone. */
  const newer = Effect.fnUntraced(function* (both: boolean) {
    const again = filesOf({ build: 1 });
    const { installation: next } = yield* built(again.files);
    again.installed.leaf = next.entries.get(packed + "leaf")!.program;
    return both
      ? {
          ...next,
          programs: [...next.programs, ...installation.programs],
          versions: new Map([...next.versions, ...installation.versions]),
        }
      : next;
  });
  const packs = new Map([["sample", installation.packs[0]!]]);
  const replacements = options.later
    ? [...(yield* built(options.later)).installation.entries.values()]
    : [];
  const versions = new Map<Program.Any, string>([
    ...installation.versions,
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
      ? installationOf(all, new Map(versions).set(shared.program, shared.version)).resolve
      : undefined,
  );
  /** A new Ledger with the first writes of `source`, up to and with `last`: what a cut there leaves. */
  const cut = Effect.fnUntraced(function* (
    source: Ledger["Service"],
    last?: number,
    by: ReturnType<typeof rules> = admitted,
  ) {
    const base = yield* Layer.build(Memory.layer(defaults, by.list).pipe(Layer.provide(by.layer)));
    const ledger = Context.get(base, Ledger);
    by.install(ledger);
    yield* copy(source, ledger, last);
    return ledger;
  });
  const ledger = yield* cut(f.ledger);
  const root = id();
  const computer = { _tag: "project", project: f.project, place: f.computer } as const;
  /** With `more`, a provider that a line names has a part that no program lists. */
  const state = { available: true, more: false };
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
  /** Another build of this kalfa, with these programs, some in another version. */
  const another = Effect.fnUntraced(function* (
    names: readonly string[],
    changed: readonly string[],
  ) {
    const { installation } = yield* built(filesOf({ changed }, names).files);
    return { installation, admitted: rules([...installation.programs, shared.program]) };
  });
  const open = Effect.fnUntraced(function* (
    opener: Arrays.NonEmptyReadonlyArray<Sender> = [f.guest],
    source = ledger,
    /** Open as a host without the rooms' guard would, which saves a timer with nobody behind it. */
    unguarded = false,
    installed: Installation = installation,
  ) {
    const held = installed === installation ? versions : installed.versions;
    const every: readonly Program.Any[] = [...held.keys(), shared.program];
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
        const packs = new Map([["sample", installed.packs[0]!]]);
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
      installer: Context.mergeAll(
        supplies,
        options.installer ?? Context.empty(),
        // A script reads the project's files, so a project that has one hands them out.
        options.script ? Context.make(Tree, yield* f.browser()) : Context.empty(),
      ) as Context.Context<never>,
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
      { installation: installed },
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
            ? {
                ...provider(bound.id, contract.role),
                contract,
                ...(state.more && { more: provider(bound.id, contract.role) }),
              }
            : undefined;
        },
        catalog: rooms.installed,
        registry: ({ runner, checked, starts, installation: catalog }) => {
          given = checked.get(installed.entries.get(packed + options.names[0]!)!.program)!;
          return (
            unguarded
              ? ProcessLedger.recoverOn(runner, {
                  place: f.computer,
                  programs: every,
                  versions: new Map([...held, [shared.program, shared.version] as const]),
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
    source: [
      "from /packs/sample use " +
        [...options.names, "leaf", ...(options.script ? [options.script] : [])].join(", "),
      ...lines,
    ].join("\n"),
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
    another,
    room,
    installation,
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
