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
import { bare, none } from "./Given.test-support.ts";
import { contextOf } from "./Given.ts";
import { Script } from "./index.ts";
import { copy } from "./node.test-support.ts";
import { native, script, source, version } from "./Pack.test-support.ts";
import { id } from "./Send.test-support.ts";
import { ScriptHost } from "./Send.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { fixture } from "./Tree.test-support.ts";
import { Tree } from "./Tree.ts";
import type { ProgramVersion } from "./version.ts";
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
  /** Later builds of a service, installed beside the first, and the build the project names for the script's role. */
  later: {
    readonly builds?: readonly Entry[];
    readonly named?: typeof ProgramVersion.Type;
    /** Scripts of the law itself, by name, with the programs they use. The project names one of those for every role in `roles`. */
    readonly own?: {
      readonly scripts: Readonly<Record<string, string>>;
      readonly programs: Readonly<Record<string, Parameters<typeof native>[1]>>;
      readonly roles: Readonly<Record<string, string>>;
    };
  } = {},
) {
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
  const scripts = !!own || defaults || ["script", "imports", "relay", "unmapped"].includes(mode);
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
        script(
          "land",
          "use @config\nfrom . use build\nargs --age = @config.maxAge\nbuild --age $age as b",
        ),
        native("build", {
          declaration: build,
          implementation: Program.implement(build, {
            init: ({ args }) => Effect.sync(() => void calls.push(["build", args.age])),
            inputs: { crash: () => Effect.void },
          }),
        }),
        script("follow", "from . use watcher\nargs --age\nwatcher --every $age as w"),
        native("watcher", {
          declaration: follower,
          implementation: Program.implement(follower, {
            init: ({ args }) => Effect.sync(() => void calls.push(["watcher", args.every])),
            inputs: { crash: () => Effect.void },
          }),
        }),
        // Another program that answers what `@config` answers.
        native("tickets/providers/urgent", source("urgent", "urgent", calls, [maxAge]), version(3)),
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
    native("listener", { declaration, implementation }, version(n)),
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
    const selected = yield* pack
      .inspect("/packs/fabrika/tickets/providers", "local")
      .pipe(Effect.provideService(Tree, tree));
    const provider = yield* pack.resolve(selected).pipe(Effect.provideService(Tree, tree));
    const prepare = (name: string) =>
      Script.prepare(
        pack,
        "/packs/fabrika",
        name,
        // In `unmapped` the project names no program for the role.
        new Map(
          mode === "unmapped"
            ? []
            : later.named || defaults
              ? [
                  [
                    defaults ? "config" : "provider",
                    {
                      registration: "/etc/config",
                      version: later.named ?? version(1),
                      room: "etc",
                      declaration: config.declaration,
                    },
                  ],
                ]
              : [
                  [
                    "provider",
                    {
                      registration: provider.name,
                      version: provider.version,
                      room: selected.room,
                      declaration: provider.declaration,
                    },
                  ],
                ],
        ),
      ).pipe(Effect.provideService(Tree, tree));
    const plans = new Map<string, Effect.Success<ReturnType<typeof prepare>>>();
    if (own) {
      const actors = new Map(
        yield* Effect.forEach(Object.entries(own.roles), ([role, name]) =>
          Effect.gen(function* () {
            const found = yield* pack.inspect("/packs/fabrika", name);
            const { room } = found;
            const { declaration, version, name: registration } = yield* pack.resolve(found);
            return [role, { registration, version, room, declaration }] as const;
          }).pipe(Effect.provideService(Tree, tree)),
        ),
      );
      for (const name of Object.keys(own.scripts))
        plans.set(
          "/packs/fabrika/" + name,
          yield* Script.prepare(pack, "/packs/fabrika", name, actors).pipe(
            Effect.provideService(Tree, tree),
          ),
        );
    }
    const plan = yield* prepare(defaults ? "land" : mode === "relay" ? "relay" : "sync_tickets");
    const outer =
      mode === "script" ? yield* prepare("outer") : defaults ? yield* prepare("follow") : undefined;
    return { plan, tree, outer, plans };
  });
  const local = {
    room: "etc",
    path: "/etc/config",
    version: version(1),
    load: Effect.succeed({ ...config, version: version(1) }),
  };
  const installation = yield* prepareStartup({
    packs: [pack],
    restart: ProcessLedger.restartAfter(Array.from({ length: retries }, () => 0)),
    changes: ["config", "stale", "other"].map((name) => ({
      _tag: "added",
      parent: "etc",
      entry: { kind: "program", name, id: version(1) },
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
          script: ({ path }) =>
            Effect.succeed(
              scriptSetup.plans.get(path) ??
                (["/packs/fabrika/outer", "/packs/fabrika/follow"].includes(path) &&
                scriptSetup.outer
                  ? scriptSetup.outer
                  : scriptSetup.plan),
            ),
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
              // No script here has a line on a process it borrowed.
              reading: {
                executable: bare(() => undefined),
                contractOf: () => undefined,
                standingOf: () => "live",
                linesOf: () => ({ lines: [], connections: () => ({ read: [], unread: false }) }),
              },
              verify: () => Effect.succeed(true),
              permits: () => true,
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
