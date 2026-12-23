import { renameSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { Agents } from "@kalfa/agents";
import { Build, type BuildHost, Settings } from "@kalfa/ci";
import type * as Local from "@kalfa/ci/local";
import * as ci from "@kalfa/fabrika/ci";
import {
  Change,
  HumanId,
  Membership,
  ProjectId,
  Sender,
  Sheet,
  Signed,
  SignIn,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, LedgerMiddleware, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Door, SendDoor, Tree, treeAdmissions } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Duration, Effect, Layer, Option, Result, Schema, Stream } from "effect";

import { installCI } from "./CI.ts";
import type { buildPacks } from "./Packs.ts";
import { type Beside, besideFrom } from "./Runner.test-support.ts";

export const jobs = [Build.JobName.make("lint"), Build.JobName.make("tests")] as const;
const values = {
  classes: [Build.PriorityClass.make("normal")],
  slots: Settings.SlotCount.make(4),
  jobs: jobs.map((name) => ({ name, counts: true })),
  conflicts: Settings.ConflictLimit.make(3),
};
export const project = ProjectId.make("trial");
export const place = Process.Place.make("local");
export const computer = Node.Computer.cases.project.make({ project, place });
const repository = Build.Repository.make("sample");
/** A key pair that signs, made from a sheet of its own. */
export const key = Effect.fnUntraced(function* (name: string) {
  const label = Sheet.Label.make(name);
  const sheet = yield* Sheet.make(label);
  return Result.getOrThrow(Sheet.signer(sheet.words, label));
});
export const database = (file: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(file, { timeout: 5000 })),
    (db) => Effect.sync(() => db.close()),
  );

export const read = (ledger: Ledger["Service"], stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0)));
export const mounted = Effect.fnUntraced(function* (
  file: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  initial: boolean,
) {
  if (initial) {
    const device = yield* key("device");
    const command = yield* key("command");
    const opener = yield* key("opener");
    const human = HumanId.make("member");
    const sender = Sender.cases.command.make({ key: command.key, actsFor: human });
    yield* Effect.scoped(Node.open({ computer, file, programs: [], senders: [sender] }));
    const rules = treeAdmissions(project, command.key);
    const db = Sqlite.fromNodeSqlite(yield* database(file));
    const ledger = yield* Ledger.pipe(
      Effect.provide(Sqlite.layer(db, undefined, rules.list).pipe(Layer.provide(rules.layer))),
    );
    const members = yield* Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, ledger),
    );
    for (const change of [
      Change.Created.make({ project, human, device: device.key, sheet: (yield* key("sheet")).key }),
      Change.Granted.make({ project, key: command.key, kind: "command" }),
      Change.Granted.make({ project, key: opener.key, kind: "command" }),
    ])
      yield* members.submit(yield* Signed.make(change, device));
    const challenge = SignIn.fromBytes(crypto.getRandomValues(new Uint8Array(32)));
    const checked = Result.getOrThrow(
      SignIn.check(
        Option.getOrThrow(yield* members.view),
        yield* SignIn.prove(project, challenge, command),
        challenge,
      ),
    );
    const alternate = Sender.cases.command.make({ key: opener.key, actsFor: human });
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed([checked])),
    );
    yield* ledger.append(
      "fixture",
      EntryId.make("opener"),
      stamp({ type: "opener", body: alternate }),
    );
    for (const [index, body] of pack.changes.entries())
      yield* ledger.append(
        Tree.stream,
        EntryId.make("pack" + index),
        stamp({ type: "changed", body, metadata: { tree: { project, sentAt: 1 } } }),
      );
    return { caller: checked, alternate, device };
  }
  const db = Sqlite.fromNodeSqlite(yield* database(file));
  const ledger = yield* Ledger.pipe(Effect.provide(Sqlite.layer(db)));
  const row = (yield* read(ledger, Tree.stream))[0]!;
  const caller = Schema.decodeUnknownSync(Schema.Struct({ senders: Schema.NonEmptyArray(Sender) }))(
    row.metadata.identity,
  ).senders[0];
  const alternate = Schema.decodeUnknownSync(Sender)((yield* read(ledger, "fixture"))[0]!.body);
  return { caller, alternate, device: undefined };
}, Effect.scoped);

/** A process to read the events of. One the project itself started has no owner. */
type Watched = Omit<typeof Target.Type, "owner"> & Partial<Pick<typeof Target.Type, "owner">>;

/** What one process shows and the events it published, read from its own journal, and a wait for the first `count` events. */
export const publicationsOf = (
  ledger: Ledger["Service"],
  program: Program.Any,
  version: string,
) => {
  const view = (target: Watched) =>
    ledger
      .transaction((tx) => ({
        view: ProcessLedger.publications(tx, { ...target, program, version }),
      }))
      .pipe(
        Effect.flatMap(({ view }) => view),
        Effect.map(Option.getOrUndefined),
      );
  const events = (target: Watched) => Effect.map(view(target), (seen) => seen?.events ?? []);
  // Wait on the actual journal head. Reprojecting an unchanged journal
  // repeatedly can use the time the recipient needs to publish its answer.
  const published = Effect.fnUntraced(function* (target: Watched, count: number) {
    const process = yield* read(ledger, ProcessLedger.streamOf(target.name));
    const started = process
      .map((row) => row.body)
      .filter(Schema.is(ProcessLedger.Started))
      .find((row) => row.id === target.id);
    if (!started) return yield* Effect.die("missing process journal");
    const stream = "journal/" + started.journal;
    for (;;) {
      const revision = yield* ledger.transaction((tx) => tx.head(stream).revision);
      const rows = yield* events(target);
      if (rows.length >= count) return rows;
      yield* ledger.wait(stream, revision);
    }
  });
  return { view, events, published };
};

export const prepare = Effect.fnUntraced(function* (
  file: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  initial: boolean,
  poll: Duration.Duration,
  uncounted: Build.JobName | false = false,
  why = 8192,
  /** Where the project keeps its own keys. With it, a member's computer can connect. */
  authorityHome?: string,
) {
  const { caller, alternate, device } = yield* mounted(file, pack, initial);
  const senders = [caller] as const;
  const tree = Tree.layer({ project, computer: place, senders });
  const settings: Settings.Values = {
    ...values,
    classes: [Build.PriorityClass.make("normal")],
    jobs: [
      { name: jobs[0], counts: jobs[0] !== uncounted },
      { name: jobs[1], counts: jobs[1] !== uncounted },
    ],
  };
  /** Runs on the project's tree, while no runner has the file open. */
  const onTree = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const db = Sqlite.fromNodeSqlite(yield* database(file));
        return yield* effect.pipe(Effect.provide(tree.pipe(Layer.provide(Sqlite.layer(db)))));
      }),
    );
  const { version } = yield* onTree(pack.inspect("/packs/fabrika", "ci"));
  const install = (hosts: Context.Context<Local.Builds | BuildHost.BuildHost>) =>
    onTree(installCI(pack, repository, settings, poll, why).pipe(Effect.provideContext(hosts)));
  /** One install for the same hosts, however many runners open on it, so the laws see whatever an install keeps between runners. */
  const installs = new Map<
    Parameters<typeof install>[0],
    Effect.Success<ReturnType<typeof install>>
  >();
  /** Opens a runner without the hosts, on the install that has them. */
  const open = Effect.fnUntraced(function* (
    hosts: Context.Context<Local.Builds | BuildHost.BuildHost>,
    different = false,
    hold = false,
    wrap: (host: Node.ProjectHost) => Node.ProjectHost = (host) => host,
    messageBytes?: number,
    handing: (call: ci.Check["Service"]["call"]) => ci.Check["Service"]["call"] = (call) => call,
    restarts?: readonly number[],
    beside: Beside = { programs: [], versions: new Map() },
  ) {
    const selected = installs.get(hosts) ?? (yield* install(hosts));
    installs.set(hosts, selected);
    const { program } = selected;
    const supervised = Program.supervise(program, {
      restart: ProcessLedger.restartAfter(restarts ?? []),
    });
    const hosted = restarts ? supervised : program;
    let trusted: Node.ProjectHost | undefined;
    let provider: ci.Check["Service"] | undefined;
    const ports: string[] = [];
    const asked: Parameters<ci.Check["Service"]["call"]>[0][] = [];
    const runner = yield* Node.openWith(
      {
        file,
        computer,
        programs: [hosted, ...beside.programs],
        versions: new Map<Program.Any, string>([[hosted, version], ...beside.versions]),
        senders: different ? [alternate] : senders,
        ...(messageBytes === undefined ? {} : { messageBytes }),
        ...(authorityHome === undefined ? {} : { authorityHome }),
      },
      (host) => {
        trusted = host;
        return Effect.gen(function* () {
          const given = yield* selected.services(
            wrap(
              hold
                ? {
                    ...host,
                    bind: (...args) =>
                      host
                        .bind(...args)
                        .pipe(
                          Effect.map((original) => ({ ...original, answer: () => Effect.never })),
                        ),
                  }
                : host,
            ),
          );
          ports.push(...given.mapUnsafe.keys());
          const real = Context.get(given, ci.Check);
          provider = real;
          const handed = handing(real.call);
          const services = Context.add(given, ci.Check, {
            ...real,
            call: (input) =>
              Effect.suspend(() => {
                asked.push(input);
                return handed(input);
              }),
          });
          const agents = yield* Effect.serviceOption(Agents);
          return Option.isSome(agents) ? Context.add(services, Agents, agents.value) : services;
        });
      },
    );
    if (!trusted || !provider) return yield* Effect.die("installer missing");
    const ledger = trusted.ledger;
    const { call } = provider;
    /** Hands the provider a check again, as the project host does on a wake. */
    const hand = (id: typeof Process.Id.Type, input: (typeof asked)[number]) =>
      call(input).pipe(Effect.provideService(ProcessLedger.Recipient, id));
    const prompt = runner.fabsh({ packs: new Map([["fabrika", pack]]) }).prompt("/public");
    const { events, published } = publicationsOf(ledger, program, version);
    /** Starts the program as a service of the project, which keeps its name when its restarts run out. */
    const serve = Effect.fnUntraced(function* (service: string) {
      const name = Process.Name.make(service);
      const target = { room: "public", name, id: Program.DeliveryId.make("serve-" + service) };
      const answer = yield* runner
        .start(target, { name, program: hosted, version, role: "root" })
        .pipe(
          Effect.provideService(Door, {
            check: () => Effect.succeed({ project, sender: caller, senders }),
          }),
        );
      if (answer._tag !== "started" || !answer.id) return yield* Effect.die(answer);
      const { id } = answer;
      const owner = (yield* ProcessLedger.registrationsOn(ledger)).find(
        ({ holder }) => holder?.id === id,
      )?.holder?.parent?.id;
      return {
        target: { name, id, ...(owner ? { owner } : {}) },
        to: { name, id, room: target.room, computer: place },
      };
    });
    const at = (stream: string) => (count: number) =>
      ledger.wait(stream, Revision.make(count - 1)).pipe(Effect.andThen(read(ledger, stream)));
    return {
      runner,
      /** What the installer handed the runner for its programs, by name. */
      ports,
      asked,
      hand,
      serve,
      prompt,
      events,
      published,
      ledger,
      version,
      facts: read(ledger, "ci/" + repository),
      results: read(ledger, "ci-results/" + repository),
      inputsAt: at("ci-inputs/" + repository),
      resultsAt: at("ci-results/" + repository),
    };
  });
  return {
    open,
    beside: (name: string) => onTree(besideFrom(pack, name)),
    caller,
    device,
    door: SendDoor.bound(project, place, senders),
    version,
  };
});

/**
 * Writes a file that a law in another process waits for. The rename puts it there whole, so the law never reads an empty or half written one,
 * and never kills its writer in between.
 */
export const put = (path: string, text: string) => {
  writeFileSync(path + ".part", text);
  renameSync(path + ".part", path);
};

export const Target = Schema.Struct({ name: Process.Name, id: Process.Id, owner: Process.Id });
export const start = Effect.fnUntraced(function* (
  app: Effect.Success<ReturnType<Effect.Success<ReturnType<typeof prepare>>["open"]>>,
  alias = "after",
) {
  const prompt = yield* app.prompt;
  const imported = yield* prompt.line("from /packs/fabrika use ci");
  if (imported._tag !== "local") return yield* Effect.die(imported);
  const line = yield* prompt.line("ci as " + alias);
  if (line._tag !== "accepted") return yield* Effect.die(line);
  const accepted = (yield* app.runner.find()).find(
    (row) => row.decision._tag === "accepted" && row.decision.entry === line.entry,
  )!;
  const step = yield* Effect.repeat(app.runner.step(accepted.send), { until: (value) => !!value });
  if (step?.result._tag !== "started") return yield* Effect.die("no started decision");
  const target = Target.make({
    name: step.result.to.name,
    id: step.result.to.id,
    owner: step.to.id,
  });
  const send = (operation: string, commit: string, id: string) =>
    prompt.line("@" + alias + " " + operation + " --commit " + commit, Program.DeliveryId.make(id));
  return { prompt, target, to: step.result.to, send };
});
