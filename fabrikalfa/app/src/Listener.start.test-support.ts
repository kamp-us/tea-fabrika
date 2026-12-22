// The real listener as a project's start file starts it: the pack installed as the app installs it, the app's own provider, one project file,
// and the project's start-up. The project host opens the file with no program of its own beside it, since it cannot start a start file's
// programs yet (https://github.com/kamp-us/tea-fabrika/issues/4204). It saves the messages and answers the reads, as in every project.
import { realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { CodeHost } from "@kalfa/codehost";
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
import { localHost, REPO } from "./Listener.test-support.ts";
import { installListener } from "./Listener.ts";
import type { buildPacks } from "./Packs.ts";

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

/** One project file whose start file started the listener, and what the listener asked of its host. */
export const started = Effect.fnUntraced(function* (
  file: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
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
  const selected = yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    return yield* installListener(pack, values).pipe(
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
  let given:
    | { readonly host: Node.RootedHost; readonly reader: listener.Reader["Service"] }
    | undefined;
  const runner = yield* Node.openWith(
    {
      file,
      computer,
      programs: [program],
      versions: new Map([[program, selected.version]]),
      senders,
      authorityHome: join(
        yield* Effect.promise(() => realpath(dirname(file))),
        basename(file) + "-authorities",
      ),
    },
    (host) =>
      selected.services(host).pipe(
        Effect.provideService(CodeHost.CodeHost, local.host),
        Effect.tap((services) =>
          Effect.sync(() => {
            const real = Context.get(services, listener.Reader);
            const { readAll } = real;
            given = {
              host,
              reader: {
                ...real,
                call: (input) => Effect.suspend(() => ((asked.alone += 1), real.call(input))),
                ...(readAll && {
                  readAll: {
                    ...readAll,
                    call: (input) =>
                      Effect.suspend(() => (joints.push(input), readAll.call(input))),
                  },
                }),
                // A stand-in: nothing here asks GitHub for anything.
                redeliver: {
                  contract: listener.redeliver,
                  call: () => Effect.sync(() => void (asked.redeliveries += 1)),
                },
              },
            };
          }),
        ),
      ),
  );
  if (!given) return yield* Effect.die("the project host gave nothing");
  const { host, reader } = given;
  const startup = yield* openStartup.pipe(
    Effect.provideService(
      StartupHost,
      StartupHost.of({
        computer,
        root: host.root,
        ledger: host.ledger,
        installation,
        contracts: new Map([[listener.Reader.key, listener.read]]),
        optional: new Map([
          [
            listener.Reader.key,
            {
              readAll: listener.readAll,
              origin: listener.origin,
              redeliver: listener.redeliver,
            },
          ],
        ]),
        available: () => true,
        authorize: () => true,
        grants: () => true,
        supply: (_choice, contract) =>
          ({ ...reader, contract }) as Program.Provider<Program.Operation>,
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
