// The ticket programs on a real project file: the pack installed as the app installs it, the project host opened and closed as a computer
// that stops and starts, and the ticket host as the app installs it. The tickets are in the project's own record.
import { FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { Reserve, reserve } from "@kalfa/fabrika/work/reserve";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Duration, Effect, Schema, type Scope, Stream } from "effect";

import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  Target,
} from "./CI.test-support.ts";
import type { buildPacks } from "./Packs.ts";
import { repository } from "./Tickets.test-support.ts";
import { ticketHosts } from "./Tickets.ts";
import { tracker } from "./Tracker.ts";

const folder = "/packs/fabrika/tickets";

export const scene = Effect.fnUntraced(function* (
  path: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  /** What `read_ticket` hears instead of Tracker's answer. */
  refusal?: Program.Refused["reason"],
  /** What answers `reserve`. Who gets the work is not every law's: a free slot is enough to see that the brief came through. */
  reserving: (
    host: Node.PayingHost,
    tickets: ReturnType<typeof tracker>,
  ) => Effect.Effect<Reserve["Service"]["call"], never, Scope.Scope> = () =>
    Effect.succeed(({ brief }) => Effect.succeed({ _tag: "held", brief })),
) {
  const { caller, device } = yield* mounted(path, pack, true);
  const senders = [caller] as const;
  /**
   * The tree a script reads its sources from, over one Ledger. A prepared script keeps the tree it was prepared with, and the host alone
   * holds the file while it is open. So this is one tree, which reads through a connection of its own first and through the host's later.
   */
  let source: Tree["Service"];
  const readBy = (ledger: Ledger["Service"]) =>
    Tree.pipe(
      Effect.provide(Tree.layer({ project, computer: place, senders })),
      Effect.provideService(Ledger, ledger),
      Effect.map((built) => void (source = built)),
    );
  const tree = Tree.of({
    open: (path) => Effect.suspend(() => source.open(path)),
    resume: (read) => Effect.suspend(() => source.resume(read)),
    check: (...args) => Effect.suspend(() => source.check(...args)),
  });
  const { filing, pickup } = yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(path));
    yield* readBy(yield* Ledger.pipe(Effect.provide(Sqlite.layer(db))));
    return {
      filing: yield* pack.resolve(yield* pack.inspect(folder, "file_ticket")),
      pickup: yield* Script.prepare(pack, "/packs/fabrika/work", "pickup"),
    };
  }).pipe(Effect.provideService(Tree, tree), Effect.scoped);
  const programs: readonly Program.Any[] = [filing.program, ...pickup.programs];
  const versions = new Map<Program.Any, string>([
    [filing.program, filing.version],
    ...pickup.versions,
  ]);
  const installed = (name: string) =>
    [...versions].find(([program]) => Program.binding(program).name === name)!;
  /** A program that is not here gets a version no program has, which the project refuses. */
  const versionOf = (path: string) =>
    ProgramVersion.make(installed("/packs/fabrika/" + path)?.[1] ?? "0".repeat(64));

  const tickets = tracker();
  const hosts = ticketHosts((path) => Effect.succeed(versionOf(path)), tickets);
  const at = { project, computer: place, repository };
  const services = Effect.fnUntraced(function* (opened: Node.PayingHost) {
    const given = yield* hosts.install(at, opened);
    // SAFETY: these are two of the services the host is for.
    const own = given as Context.Context<FileTicket | ReadTicket>;
    const reading = Context.get(own, ReadTicket);
    const call = yield* reserving(opened, tickets);
    return own.pipe(
      Context.add(ReadTicket, {
        ...reading,
        call: (input) =>
          refusal
            ? Effect.succeed({ _tag: "failed", reason: refusal } as const)
            : reading.call(input),
      }),
      // A script takes its sources from what the host gives.
      Context.add(Tree, tree),
      // How long it is asked is not this law's either.
      Context.add(Program.AskWait, Duration.seconds(1)),
      Context.add(Reserve, Reserve.of({ contract: reserve, call })),
    );
  });

  /** The project's record while the host has the file open. */
  let held: Ledger["Service"] | undefined;
  /** One life of the project host, from here to the end of the scope. */
  const open = Effect.gen(function* () {
    let trusted: Node.ProjectHost | undefined;
    const runner = yield* Node.openWith(
      { file: path, computer, programs, versions, senders, admissions: hosts.admissions },
      (opened) => {
        trusted = opened;
        return Effect.andThen(readBy(opened.ledger), services(opened)).pipe(Effect.orDie);
      },
    ).pipe(Effect.provideService(Tree, tree));
    const { ledger } = trusted!;
    held = ledger;
    yield* Effect.addFinalizer(() => Effect.sync(() => (held = undefined)));
    const door = SendDoor.bound(project, place, senders);
    const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
    const prompt = yield* live(
      runner
        .fabsh({
          packs: new Map([["fabrika", pack]]),
          script: () => Effect.succeed(pickup.declaration),
        })
        .prompt("/public"),
    );
    /** What a started process published and shows, once there is an event. */
    const look = Effect.fnUntraced(function* (registration: string, target: typeof Target.Type) {
      const seen = publicationsOf(ledger, ...installed(registration));
      // A program that never works fails the law by what it shows, not by a hang.
      const events = yield* seen
        .published(target, 1)
        .pipe(Effect.timeoutOrElse({ duration: "25 seconds", orElse: () => Effect.succeed([]) }));
      return {
        events: events.map(({ event }) => event),
        shown: (yield* seen.view(target))?.outputs,
      };
    });
    /** Types one line, and gives its receipt and the process it started. */
    const type = Effect.fnUntraced(function* (registration: string, line: string, key: string) {
      const at = registration.lastIndexOf("/");
      const imported = yield* live(
        prompt.line("from " + registration.slice(0, at) + " use " + registration.slice(at + 1)),
      );
      if (imported._tag !== "local") return yield* Effect.die(imported);
      const reply = yield* live(prompt.line(line, Program.DeliveryId.make(key)));
      if (reply._tag !== "accepted") return yield* Effect.die(reply);
      const sent = (yield* live(runner.find())).find(
        ({ decision }) => decision._tag === "accepted" && decision.entry === reply.entry,
      )!;
      const step = yield* Effect.repeat(live(runner.step(sent.send)), {
        until: (value) => !!value,
      });
      if (step?.result._tag !== "started") return yield* Effect.die("not started");
      const { to } = step.result;
      return { reply, target: Target.make({ name: to.name, id: to.id, owner: step.to.id }) };
    });
    /** What the person who types is told in private. */
    const told = Effect.gen(function* () {
      const { notices } = yield* live(prompt.display);
      return (yield* live(notices)).map(({ text }) => text);
    });
    /** The events of the one step a job started from this program. */
    const stepOf = Effect.fnUntraced(function* (registration: string, job: typeof Target.Type) {
      const name = Script.childName(job.id, 0);
      const rows = yield* Stream.runCollect(
        ledger.read(ProcessLedger.streamOf(name), Revision.make(0)),
      );
      const start = Schema.decodeUnknownSync(ProcessLedger.Starting)(rows[0]!.body);
      return yield* look(registration, Target.make({ name, id: start.id, owner: job.id }));
    });
    return { type, look, told, stepOf };
  });
  const count = (ledger: Ledger["Service"]) =>
    ledger.transaction((tx) => Number(tx.head("tracker/" + project).revision));
  /** How many changes of tickets are saved. While the host is closed, a connection of its own counts them. */
  const filed = Effect.suspend(() =>
    held
      ? count(held)
      : Effect.gen(function* () {
          const db = Sqlite.fromNodeSqlite(yield* database(path));
          return yield* Effect.flatMap(Ledger, count).pipe(Effect.provide(Sqlite.layer(db)));
        }).pipe(Effect.scoped),
  );
  return { open, filed, caller, device };
});
