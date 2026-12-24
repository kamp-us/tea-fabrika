import { ProjectId } from "@kalfa/identity";
import { defaults, EntryId, Ledger, RemoteLedger, type Transaction } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Schema, Scope } from "effect";
import { Digest } from "effect/crypto";

import { type Declarations, KnownPrograms } from "./Bindings.ts";
import { assemble } from "./build-pack.ts";
import { approvals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { none } from "./Given.test-support.ts";
import { contextOf } from "./Given.ts";
import { Script } from "./index.ts";
import { copy } from "./node.test-support.ts";
import { native, script, source, version } from "./Pack.test-support.ts";
import { stepRunnersOf } from "./ProgramRights.test-support.ts";
import { contractOf } from "./Script.ts";
import { id } from "./Send.test-support.ts";
import { ScriptHost, standingOf } from "./Send.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { fixture } from "./Tree.test-support.ts";
import { Tree } from "./Tree.ts";
import { installation as installed } from "./Versions.ts";
import { watcher } from "./Watcher.ts";
import { rules, stamped } from "./Writers.ts";

type Entry = NonNullable<StartupHost["Service"]["replacements"]>[number];

export const contract = {
  role: "provider",
  operation: "watch",
  path: ["tickets"],
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
};
const part = <const N extends string>(operation: N) => ({ ...contract, operation });
/** The optional members of `Watch`, each an operation of its own. */
export const parts = { peek: part("peek"), poke: part("poke"), prune: part("prune") };
export class Watch extends Context.Service<
  Watch,
  Program.Provider<typeof contract> & {
    readonly [K in keyof typeof parts]?: Program.Provider<(typeof parts)[K]>;
  }
>()("test/Watch") {}
const other = { ...contract, role: "other" };
class Other extends Context.Service<Other, Program.Provider<typeof other>>()("test/Other") {}
const aged = { ...contract, age: { _tag: "argument", name: "every" } } as const;
class Aged extends Context.Service<Aged, Program.Provider<typeof aged>>()("test/Aged") {}
/** What `/etc/config` answers a script that leaves its age out, in `default`. */
const maxAge = {
  operation: "maxAge",
  version: "1",
  input: Schema.Struct({}),
  answer: Schema.Duration,
  events: {},
};
const land = "use @config\nfrom . use build\nargs --age = @config.maxAge\nbuild --age $age as b";
/** The scripts of `default`. */
const asking = {
  land,
  // Two roles, each asked for an argument of its own.
  split: `use @config
use @quota
from . use build
args --age = @config.maxAge
     --limit = @quota.maxAge
build --age $age as b
build --age $limit as c`,
  over: "use @config\nfrom . use land\nland as l",
  follow: "from . use watcher\nargs --age\nwatcher --every $age as w",
  // A line that needs the role's program, in a script and in one that it calls.
  hears: "use @config\nfrom . use build\nbuild --age 1sec as b\n@config: ended -> alone",
  calls: "use @config\nfrom . use hears\nhears as h\n@h: alone -> alone",
};
/** What an update of kalfa can change in `default`: the text of `land`, or a program's version. */
export type Part = "land" | "build" | "config" | "urgent" | "listener";
export const flow = Program.make("shared-flow").pipe(
  Program.inputs(Schema.String, () => Effect.void),
);
export const key = EntryId.make;
export const name = Process.Name.make;
export const listener = "/packs/fabrika/listener";
export const file = (request: string, source: string, deploy = request) => ({
  request: key(request),
  source,
  deploy,
});
export const line = (repo: string, alias = "changes") =>
  'summon listener --repo "' +
  repo +
  '" --min-watch-interval 10sec --catch-up-every 5min as ' +
  alias;
export const both = (repo: string) =>
  [
    "from /packs/fabrika use listener",
    "from . use config",
    line(repo),
    "summon config as board",
  ].join("\n");
export const stamp = (project: ProjectId) => ({
  writer: { _tag: "runner" },
  identity: { _tag: "project", project, program: "root" },
});
/** A project host's ledger, holding the members, the tree and the grants of `source`. */
export const joined = Effect.fnUntraced(function* (
  programs: readonly Program.Any[],
  source: Ledger["Service"],
  resolve?: Parameters<typeof rules>[2],
) {
  const admission = rules(programs, undefined, resolve);
  const raw = yield* Layer.build(
    Memory.layer(defaults, admission.list).pipe(Layer.provide(admission.layer)),
  );
  // A saved stop or kill goes in through this check.
  admission.install(Context.get(raw, Ledger));
  yield* copy(source, Context.get(raw, Ledger));
  return raw;
});
export const lab = Effect.fnUntraced(function* (
  n: number,
  retries = 0,
  mode = "",
  reverse = false,
  /**
   * Later builds of a service, installed beside the first, the version of `/etc/config` this kalfa installs, and in `default` the parts that
   * another kalfa has another version of.
   */
  later: {
    readonly builds?: readonly Entry[];
    readonly config?: number;
    readonly updated?: readonly Part[];
    /** Scripts of the law itself, by name, with the programs they use. */
    readonly own?: {
      readonly scripts: Readonly<Record<string, string>>;
      readonly programs: Readonly<Record<string, Parameters<typeof native>[1]>>;
    };
  } = {},
) {
  const at = (part: Part, n: number) => version(later.updated?.includes(part) ? n + 40 : n);
  const configured = at("config", later.config ?? 1);
  const project = ProjectId.make("p" + n);
  const root = id();
  const computer = { _tag: "project", project, place: Process.Place.make("place" + n) } as const;
  const calls: unknown[] = [];
  const denied = new Set<string>();
  const state = {
    opens: 0,
    root: true,
    launch: true,
    compatible: true,
    init: Effect.void as Effect.Effect<void, string>,
    change: (tx: Transaction) => tx,
    ack: Effect.void,
    supplied: Effect.void as Effect.Effect<void>,
  };
  const common = {
    args: {},
    inputs: { crash: Schema.Int.annotate({ actions: [] }) },
    events: {},
    outputs: {},
    startup: { actions: ["read"] },
    needs: [],
  };
  const declaration = Program.make("listener", {
    ...common,
    args: {
      repo: Schema.String,
      "min-watch-interval": Schema.Duration,
      "catch-up-every": Schema.Duration,
    },
    // In `default` a step needs what it serves.
    ...(mode === "default" && {
      provides: [{ ...contract, minimum: { argument: "min-watch-interval" } }],
    }),
  });
  const implementation = Program.implement(declaration, {
    init: ({ args }) =>
      Effect.suspend(() => {
        calls.push(args);
        return state.init;
      }),
    inputs: { crash: () => Effect.die("crash") },
  });
  const tracker = (key: string) => {
    const needs = [
      { service: Watch, contract, optional: parts },
      ...(mode === "siblings" ? [{ service: Other, contract: other }] : []),
    ];
    const sync = Program.make(key, { ...common, needs: reverse ? needs.reverse() : needs });
    return {
      declaration: sync,
      implementation: Program.implement(sync, {
        init: () =>
          Effect.gen(function* () {
            yield* (yield* Watch).call(n);
          }),
        inputs: { crash: () => Effect.void },
      }),
    };
  };
  const tick = Program.make("tick", {
    ...common,
    startup: { actions: [] },
    inputs: { update: Schema.Struct({ value: Schema.Int }).annotate({ actions: [] }) },
  });
  /** A program that takes its start message, and these inputs beside it. */
  const starter = (name: string, more: readonly string[]) => {
    const declaration = Program.make(name, {
      ...common,
      startup: { actions: [] },
      inputs: Object.fromEntries(
        ["@wake", ...more].map((input) => [
          input,
          Schema.Record(Schema.String, Schema.Never).annotate({ actions: [] }),
        ]),
      ),
    });
    const inputs = Object.fromEntries(
      Object.keys(declaration.inputs).map((input) => [
        input,
        () => Effect.sync(() => void calls.push([name, input])),
      ]),
    );
    const init = () => Effect.sync(() => void calls.push(["init", name]));
    return native(name, {
      declaration,
      implementation: Program.implement(declaration, { init, inputs }),
    });
  };
  // In `default`, a script asks `@config` for the argument its line leaves out.
  const defaults = mode === "default";
  const { own } = later;
  const scripts = !!own || defaults || ["script", "imports", "relay"].includes(mode);
  const build = Program.make("build", {
    ...common,
    args: { age: Schema.Duration },
    startup: { actions: [] },
  });
  const follower = Program.make("watcher", {
    ...common,
    args: { every: Schema.Duration },
    startup: { actions: [] },
    needs: [{ service: Aged, contract: aged }],
  });
  const programs = defaults
    ? [
        ...Object.entries(asking).map(([name, text]) =>
          script(name, name === "land" && later.updated?.includes("land") ? text + "\n" : text),
        ),
        native(
          "build",
          {
            declaration: build,
            implementation: Program.implement(build, {
              init: ({ args }) => Effect.sync(() => void calls.push(["build", args.age])),
              inputs: { crash: () => Effect.void },
            }),
          },
          at("build", 1),
        ),
        native("watcher", {
          declaration: follower,
          implementation: Program.implement(follower, {
            init: ({ args }) => Effect.sync(() => void calls.push(["watcher", args.every])),
            inputs: { crash: () => Effect.void },
          }),
        }),
        // Another program that answers what `@config` answers.
        native(
          "tickets/providers/urgent",
          source("urgent", "urgent", calls, [maxAge]),
          at("urgent", 3),
        ),
      ]
    : mode === "relay"
      ? [
          // A script with no `use` line of its own: only its step needs the provider.
          script("relay", "from . use sync_leaf\nsync_leaf as leaf"),
          native("sync_leaf", tracker("sync_leaf")),
        ]
      : scripts
        ? [
            script(
              "sync_tickets",
              "use @provider\nfrom . use tick, listener\ninputs update t.update\ntick as t",
            ),
            ...(mode === "script"
              ? [
                  script(
                    "outer",
                    "use @provider\nfrom . use sync_tickets\ninputs update t.update\nsync_tickets as t",
                  ),
                ]
              : []),
            native("tick", {
              declaration: tick,
              implementation: Program.implement(tick, {
                init: () =>
                  Effect.sync(() => {
                    calls.push("tick");
                  }),
                inputs: { update: () => Effect.void },
              }),
            }),
          ]
        : [
            native("sync_tickets", tracker("sync_tickets")),
            ...(mode === "shared" ? [native("mirror", tracker("mirror"))] : []),
            ...(mode === "message" ? [starter("once", []), starter("both", ["update"])] : []),
          ];
  const config = source(
    "config",
    "config",
    calls,
    mode === "relay" ? [contract] : defaults ? [maxAge] : [],
  );
  const pack = yield* assemble("fabrika", [
    native("listener", { declaration, implementation }, at("listener", n)),
    // In `relay` it serves nothing, or only another version of the operation.
    native(
      "tickets/providers/local",
      source(
        "local",
        "local",
        calls,
        mode === "relay" && reverse ? [{ ...contract, version: "2" }] : [],
      ),
    ),
    native("other/listener", { declaration, implementation }, version(n + 1)),
    native(
      "broken",
      source("broken", "ok", calls),
      version(1),
      Effect.succeed(source("broken", "wrong", calls)),
    ),
    ...(reverse ? programs.reverse() : programs),
    ...Object.entries(own?.programs ?? {}).map(([path, pair], i) =>
      native(path, pair, version(50 + i)),
    ),
    ...Object.entries(own?.scripts ?? {}).map(([name, text]) => script(name, text)),
  ]).pipe(Effect.provide(Digest.layerWebCrypto));
  const f = yield* fixture({ id: n, word: n, order: false });
  for (const change of pack.changes) yield* f.change(change);
  const scriptSetup = yield* Effect.gen(function* () {
    if (!scripts) return;
    const tree = yield* f.browser();
    const plans = new Map<string, Effect.Success<ReturnType<typeof Script.prepare>>>();
    const base = defaults
      ? Object.keys(asking)
      : mode === "relay"
        ? ["relay"]
        : ["sync_tickets", ...(mode === "script" ? ["outer"] : [])];
    for (const name of [...base, ...Object.keys(own?.scripts ?? {})])
      plans.set(
        "/packs/fabrika/" + name,
        yield* Script.prepare(pack, "/packs/fabrika", name).pipe(Effect.provideService(Tree, tree)),
      );
    return { plans, tree };
  });
  const local = {
    room: "etc",
    path: "/etc/config",
    version: configured,
    load: Effect.succeed({ ...config, version: configured }),
  };
  const installation = yield* prepareStartup({
    packs: [pack],
    restart: ProcessLedger.restartAfter(Array.from({ length: retries }, () => 0)),
    changes: ["config", "stale", "other"].map((name) => ({
      _tag: "added",
      parent: "etc",
      entry: { kind: "program", name, id: name === "config" ? configured : version(1) },
    })),
    direct: [
      local,
      {
        ...local,
        path: "/etc/stale",
        version: version(2),
        load: Effect.succeed({ ...source("stale", "stale", calls), version: version(2) }),
      },
      {
        ...local,
        path: "/etc/other",
        room: "bin",
        load: Effect.succeed({ ...source("other", "other", calls), version: version(1) }),
      },
    ],
    ...(scriptSetup
      ? {
          script: ({ path }) => Effect.succeed(scriptSetup.plans.get(path)!),
        }
      : {}),
  });
  const builds = later.builds ?? [];
  const all = [...installation.programs, ...builds.map((b) => b.program), flow];
  const known = new Map([
    ...installation.versions,
    ...builds.map((b) => [b.program, b.version] as const),
  ]);
  // The project's own members, tree and grants, so mail a law writes by hand comes from somebody who may use a pack's room.
  yield* f.grant("packs", "user", f.them);
  const raw = yield* joined(
    all,
    f.ledger,
    builds.length ? installed(all, known).resolve : undefined,
  );
  const ledger = Context.get(raw, Ledger);
  const member = (yield* stamped(raw, [f.guest])).runner;
  const revoke = Effect.andThen(f.revoke, copy(f.ledger, ledger));
  const host = StartupHost.of({
    computer,
    root,
    installation,
    relationships: stepRunnersOf(installation),
    ledger: Ledger.of({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx) => step(state.change(tx))).pipe(Effect.tap(() => state.ack)),
    }),
    contracts: new Map([
      [Watch.key, contract],
      [Other.key, other],
      [Aged.key, aged],
    ]),
    other: new Map([[flow, undefined]]),
    replacements: builds,
    registry: Effect.fnUntraced(function* ({
      runner,
      checked,
      programs,
      versions,
      installation,
      guard,
    }) {
      state.opens++;
      const provided = yield* Layer.build(
        Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
          Layer.provide(Layer.succeed(RemoteLedger, runner)),
        ),
      );
      const watches = watcher(runner);
      const known: Declarations = (program, version) =>
        installation.candidates(program, version)[0]?.declaration;
      const scripts = scriptSetup
        ? Context.make(KnownPrograms, known).pipe(
            Context.add(ScriptHost, {
              ledger: runner,
              place: computer.place,
              // As the real host reads a job's lines. No room here has a line of its own.
              reading: {
                executable: installation.executable,
                contractOf,
                standingOf,
                linesOf: () => ({ lines: [], connections: () => ({ read: [], unread: false }) }),
              },
              verify: () => Effect.succeed(true),
              permits: () => true,
              line: () => Effect.succeed(undefined),
              setAside: () => Effect.void,
              wasSetAside: () => false,
              answers: () => Effect.succeed(undefined),
              // The real watch. The project's member tells the job, as they send it everything else here.
              watch: (job, _, wait) =>
                watches.set(
                  job,
                  wait && {
                    ...wait,
                    tell: (id) =>
                      member
                        .append("inbox/" + job.name, key(id), {
                          type: "message",
                          body: { _tag: "@wake" },
                        })
                        .pipe(Effect.as("told" as const), Effect.orDie),
                  },
                ),
              unwatch: watches.end,
              dispatch: (_, action) =>
                Effect.sync(() => {
                  calls.push(action.to.name);
                }),
            }),
          )
        : Context.empty();
      const supplies = scriptSetup
        ? { ...none, installer: Context.make(Tree, scriptSetup.tree) }
        : none;
      return yield* ProcessLedger.recoverOn(runner, {
        programs,
        installation: { ...installation, contextOf: contextOf(supplies, scripts, checked) },
        versions,
        root,
        place: computer.place,
        guard: yield* guard,
      }).pipe(Effect.provideContext(Context.add(provided, Scope.Scope, yield* Effect.scope)));
    }),
    available: () => state.root,
    authorize: () => state.launch,
    grants: (_, scope, path, actions) =>
      scope === project &&
      !denied.has(path) &&
      (path === "root"
        ? actions.join() === "start"
        : path.endsWith("/listener") ||
            (!scripts && path.endsWith("/sync_tickets")) ||
            path.endsWith("/mirror") ||
            path.endsWith("/sync_leaf") ||
            path.endsWith("/relay")
          ? actions.join() === "read"
          : actions.length === 0),
    supply: (choice, need) =>
      state.compatible && choice.bindings[0]?.role === "provider"
        ? {
            contract: need,
            call: (value) =>
              Effect.andThen(
                state.supplied,
                Effect.sync(() => {
                  calls.push([choice.program, choice.bindings[0]?.id, value]);
                  return value;
                }),
              ),
          }
        : undefined,
  });
  const open = openStartup.pipe(Effect.provideService(StartupHost, host));
  /** Its owner, with every right in the rooms a start file starts programs from, and what they may ask from a prompt. */
  const controller = Effect.gen(function* () {
    for (const room of ["etc", "packs"]) yield* f.setup(room);
    yield* copy(f.ledger, ledger);
    const chain = [f.host] as const;
    const { runner } = yield* stamped(raw, chain);
    const bound = yield* controls({ project, place: computer.place }, chain, approvals().authority);
    return { runner, submit: bound.forRunner(runner, root) };
  });
  return {
    host,
    open,
    ledger,
    root,
    project,
    calls,
    state,
    denied,
    raw,
    people: f,
    member,
    revoke,
    controller,
  };
});
export const stop = (
  p: Effect.Success<typeof openStartup>,
  root: typeof Process.Id.Type,
  target: { name: typeof Process.Name.Type; id: typeof Process.Id.Type },
) =>
  p.registry.terminateChild(target, {
    root,
    id: "stop" + target.id,
    caller: { name: "root", pid: Process.Pid.make("caller") },
  });
