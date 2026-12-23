// The real listener as a project's start file starts it: the pack installed as the app installs it, the app's own provider, one project file,
// and the project's start-up. The project host saves the messages and answers the reads, as in every project. Its own recovery starts the start
// file's programs too when a law asks for that, as `kalfa up` does. Else a second one starts them, over a host with no start file.
import { realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { CodeHost } from "@kalfa/codehost";
import type { Setting } from "@kalfa/config";
import * as listener from "@kalfa/fabrika/listener";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { openStartup, prepareStartup, StartupHost } from "@kalfa/os/startup";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Schema, Scope } from "effect";

import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  Target,
} from "./CI.test-support.ts";
import { until, values } from "./Listener.project.test-support.ts";
import { gated, localHost, REPO } from "./Listener.test-support.ts";
import { installListener } from "./Listener.ts";
import type { buildPacks } from "./Packs.ts";
import { livesOn } from "./Runner.test-support.ts";

const version = ProgramVersion.make("1".padStart(64, "0"));
const nothing = {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
};
/** A program that only holds the name a line binds a role to. */
const held = Program.make("held", nothing);
const holder = {
  declaration: held,
  implementation: Program.implement(held, { inputs: {} }),
  version,
};

const Answered = Schema.Struct({
  name: Schema.Literal("answered"),
  data: Schema.Struct({ watch: Schema.String, account: Schema.optionalKey(Schema.Json) }),
});

/** What a law puts into the project. */
interface Given {
  /** The project host joins the start file's programs to its own recovery, as `kalfa up` has it, so it also starts an approved life. */
  readonly joined?: boolean;
  readonly readTimeout?: typeof Setting.DurationText.Type;
  /** Stands around the listener's check of each delivery. */
  readonly checking?: (check: Effect.Effect<boolean>) => Effect.Effect<boolean>;
}

/** One project file whose start file started the listener, and what the listener asked of its host. */
export const started = Effect.fnUntraced(function* (
  file: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  given: Given = {},
) {
  const { caller } = yield* mounted(file, pack, true);
  const senders = [caller] as const;
  // A start file's process runs in its program's own room, so the one who sends to it needs the right to use the pack's room.
  yield* Effect.gen(function* () {
    const ledger = yield* Ledger.pipe(
      Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
    );
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed(senders)),
    );
    yield* ledger.append(
      Permissions.STREAM,
      EntryId.make("use-packs"),
      stamp({
        type: "Write",
        body: { object: "room:packs", relation: "user", subject: "human:" + caller.actsFor },
        metadata: { tree: { project, sentAt: 1 } },
      }),
    );
  }).pipe(Effect.scoped);
  const local = yield* localHost;
  const { service, reads, gate } = gated(local.host);
  const selected = yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    return yield* installListener(pack, {
      ...values,
      readTimeout: given.readTimeout ?? values.readTimeout,
    }).pipe(
      Effect.provide(
        Tree.layer({ project, computer: place, senders }).pipe(Layer.provide(Sqlite.layer(db))),
      ),
    );
  }).pipe(Effect.scoped);
  const installation = yield* prepareStartup({
    packs: [pack],
    restart: ProcessLedger.restartAfter([0]),
    changes: [
      { _tag: "added", parent: "etc", entry: { kind: "program", name: "held", id: version } },
    ],
    direct: [{ room: "etc", path: "/etc/held", version, load: Effect.succeed(holder) }],
  });
  const path = "/packs/fabrika/listener";
  const { program } = installation.entries.get(path)!;

  const joints: Array<typeof listener.readAll.input.Type> = [];
  const asked = { alone: 0, redeliveries: 0 };
  /** Each read the listener asked of one watch, by the read's token, alone or with others. */
  const tokens: Array<{ readonly watch: string; readonly token: string }> = [];
  /** Each answer the project host took, by the watch it went through and its key. */
  const taken: Array<{ readonly watch: string; readonly key: string }> = [];
  let opened:
    | { readonly host: Node.RootedHost; readonly reader: listener.Reader["Service"] }
    | undefined;
  const start = {
    installation,
    contracts: new Map([[listener.Reader.key, listener.read]]),
    optional: new Map([
      [
        listener.Reader.key,
        {
          readAll: listener.readAll,
          origin: listener.origin,
          fromAsker: listener.fromAsker,
          redeliver: listener.redeliver,
        },
      ],
    ]),
    available: () => true,
    authorize: () => true,
    grants: () => true,
    supply: (_choice, contract) =>
      ({ ...opened?.reader, contract }) as Program.Provider<Program.Operation>,
  } satisfies Partial<StartupHost["Service"]>;
  const runner = yield* Node.openWith(
    {
      file,
      computer,
      programs: [program],
      versions: new Map([[program, selected.version]]),
      ...(given.joined ? { startup: start } : {}),
      senders,
      authorityHome: join(
        yield* Effect.promise(() => realpath(dirname(file))),
        basename(file) + "-authorities",
      ),
    },
    (host) =>
      selected
        .services({
          ...host,
          bind: (name, at, watch, message) =>
            Effect.map(host.bind(name, at, watch, message), (original) => ({
              ...original,
              answer: (key, body) =>
                Effect.tap(original.answer(key, body), (took) =>
                  Effect.sync(() => void (took && taken.push({ watch, key }))),
                ),
            })),
        })
        .pipe(
          Effect.provideService(CodeHost.CodeHost, service),
          Effect.map((services) => {
            const real = Context.get(services, listener.Reader);
            const { readAll, origin } = real;
            opened = {
              host,
              reader: {
                ...real,
                call: (input) =>
                  Effect.suspend(() => {
                    asked.alone += 1;
                    tokens.push({ watch: input.read.watch, token: input.token.id });
                    return real.call(input);
                  }),
                ...(readAll && {
                  readAll: {
                    ...readAll,
                    call: (input) =>
                      Effect.suspend(() => {
                        joints.push(input);
                        for (const { watch } of input.watches)
                          tokens.push({ watch, token: input.token.id });
                        return readAll.call(input);
                      }),
                  },
                }),
                ...(origin && {
                  origin: {
                    ...origin,
                    call: (input) => (given.checking ?? ((check) => check))(origin.call(input)),
                  },
                }),
                // A stand-in: nothing here asks GitHub for anything.
                redeliver: {
                  contract: listener.redeliver,
                  call: () => Effect.sync(() => void (asked.redeliveries += 1)),
                },
              },
            };
            return Context.add(services, listener.Reader, opened.reader);
          }),
        ),
  );
  if (!opened) return yield* Effect.die("the project host gave nothing");
  const { host } = opened;
  const alone = openStartup.pipe(
    Effect.provideService(
      StartupHost,
      StartupHost.of({
        computer,
        root: host.root,
        ledger: host.ledger,
        ...start,
        registry: Effect.fnUntraced(function* ({
          runner,
          programs,
          versions,
          checked,
          installation,
          guard,
        }) {
          const saved = yield* Layer.build(
            Layer.merge(JournalLedger.layer(), SupervisorLedger.layer).pipe(
              Layer.provide(Layer.succeed(RemoteLedger, runner)),
            ),
          );
          return yield* ProcessLedger.recoverOn(runner, {
            programs,
            versions,
            installation: {
              ...installation,
              contextOf: (program) => checked.get(program) ?? Context.empty(),
            },
            root: host.root,
            place,
            guard: yield* guard,
          }).pipe(Effect.provideContext(Context.add(saved, Scope.Scope, yield* Effect.scope)));
        }),
      }),
    ),
  );
  const startup = given.joined ? runner.startup : yield* alone;
  if (!startup) return yield* Effect.die("the project host joined no start file");
  const reports = yield* startup.deploy({
    request: EntryId.make("first"),
    deploy: "first",
    source: [
      "from . use held",
      "from /packs/fabrika use listener",
      "summon held as codehost",
      `summon listener --repo ${REPO} --min-watch-interval 0sec --catch-up-every 10min as changes`,
    ].join("\n"),
  });
  const actual = reports.find(({ name }) => name === "changes")?.actual;
  if (!actual) return yield* Effect.die(new Error(JSON.stringify(reports)));

  const door = SendDoor.bound(project, place, senders);
  const send = (id: string, message: Schema.Json) =>
    runner
      .send({ name: actual.name, id: actual.id }, Program.DeliveryId.make(id), message)
      .pipe(Effect.provideService(SendDoor, door));
  const seen = publicationsOf(host.ledger, program, selected.version);
  const target = Target.make({ name: actual.name, id: actual.id, owner: host.root });
  /** Waits until the listener told this many answers, and gives whom each names. */
  const told = (count: number) =>
    until(
      Effect.map(seen.events(target), (events) => {
        const answers = events.map(({ event }) => event).filter(Schema.is(Answered));
        return answers.length >= count ? answers.map(({ data }) => data.account) : undefined;
      }),
      "100 millis",
    );
  return {
    ...livesOn(host.ledger, senders),
    target,
    reads,
    gate,
    tokens,
    taken,
    runner,
    ledger: host.ledger,
    door,
    name: Process.Name.make("changes"),
    local,
    joints,
    asked,
    send,
    told,
  };
});
