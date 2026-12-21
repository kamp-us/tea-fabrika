import { ProjectId } from "@kalfa/identity";
import { defaults, EntryId, Ledger, type Transaction } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Layer, Schedule, Schema } from "effect";
import { Digest } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import { native, script, source, version } from "./Pack.test-support.ts";
import { id } from "./Send.test-support.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { rules } from "./Writers.ts";

const contract = {
  role: "provider",
  operation: "watch",
  path: ["tickets"],
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
};
class Watch extends Context.Service<Watch, Program.Provider<typeof contract>>()("test/Watch") {}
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
export const lab = Effect.fnUntraced(function* (n: number, retries = 0) {
  const project = ProjectId.make("p" + n);
  const root = id();
  const computer = { _tag: "project", project, place: Process.Place.make("place" + n) } as const;
  const calls: unknown[] = [];
  const denied = new Set<string>();
  const state = {
    root: true,
    launch: true,
    compatible: true,
    init: Effect.void as Effect.Effect<void, string>,
    change: (tx: Transaction) => tx,
    ack: Effect.void,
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
  });
  const implementation = Program.implement(declaration, {
    init: ({ args }) =>
      Effect.suspend(() => {
        calls.push(args);
        return state.init;
      }),
    inputs: { crash: () => Effect.die("crash") },
  });
  const sync = Program.make("sync_tickets", { ...common, needs: [{ service: Watch, contract }] });
  const tracker = {
    declaration: sync,
    implementation: Program.implement(sync, {
      init: () =>
        Effect.gen(function* () {
          yield* (yield* Watch).call(n);
        }),
      inputs: { crash: () => Effect.void },
    }),
  };
  const config = source("config", "config", calls);
  const pack = yield* assemble("fabrika", [
    native("listener", { declaration, implementation }, version(n)),
    native("tickets/providers/local", source("local", "local", calls)),
    native("other/listener", { declaration, implementation }, version(n + 1)),
    native(
      "broken",
      source("broken", "ok", calls),
      version(1),
      Effect.succeed(source("broken", "wrong", calls)),
    ),
    script("sync_tickets", "use @provider"),
  ]).pipe(Effect.provide(Digest.layerWebCrypto));
  const local = {
    room: "etc",
    path: "/etc/config",
    version: version(1),
    load: Effect.succeed({ ...config, version: version(1) }),
  };
  const installation = yield* prepareStartup({
    packs: [pack],
    restart: Schedule.recurs(retries),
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
    script: ({ version }) => Effect.succeed({ ...tracker, version }),
  });
  const admission = rules(installation.programs);
  const raw = yield* Layer.build(
    Memory.layer(defaults, admission.list).pipe(Layer.provide(admission.layer)),
  );
  const ledger = Context.get(raw, Ledger);
  const host = StartupHost.of({
    computer,
    root,
    installation,
    ledger: Ledger.of({
      ...ledger,
      transaction: (step) =>
        ledger.transaction((tx) => step(state.change(tx))).pipe(Effect.tap(() => state.ack)),
    }),
    available: () => state.root,
    authorize: () => state.launch,
    grants: (_, scope, path, actions) =>
      scope === project &&
      !denied.has(path) &&
      (path === "root"
        ? actions.join() === "start"
        : path.endsWith("/listener") || path.endsWith("/sync_tickets")
          ? actions.join() === "read"
          : actions.length === 0),
    supply: (choice, need) =>
      state.compatible && choice.bindings[0]?.role === "provider"
        ? {
            contract: need,
            call: (value) =>
              Effect.sync(() => {
                calls.push([choice.program, choice.bindings[0]?.id, value]);
                return value;
              }),
          }
        : undefined,
  });
  const open = openStartup.pipe(Effect.provideService(StartupHost, host));
  return { host, open, ledger, root, project, calls, state, denied, raw };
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
