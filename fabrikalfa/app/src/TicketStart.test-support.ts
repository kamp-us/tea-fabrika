// The ticket programs on a real project file: the pack installed as the app installs it, the project host opened and closed as a computer
// that stops and starts, and Tracker behind the host's own `bind`. Tracker keeps its tickets in a Ledger of its own, which outlives the host.
import { file, FileTicket } from "@kalfa/fabrika/tickets/file_ticket";
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import { Reserve, reserve } from "@kalfa/fabrika/work/reserve";
import { child, EntryId, EntryName, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Duration, Effect, Layer, Option, Result, Schema, Stream } from "effect";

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
import { TicketAdmission, tracker } from "./Tracker.ts";

const tickets = "/packs/fabrika/tickets";
/** What the runner is expected to send, written out here so that a changed shape fails at the host's own check of the saved request. */
const start = { _tag: "@wake", data: {} } as const;

export const scene = Effect.fnUntraced(function* (
  path: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  /** What `read_ticket` hears instead of Tracker's answer. */
  refusal?: Program.Refused["reason"],
) {
  const { caller } = yield* mounted(path, pack, true);
  const senders = [caller] as const;
  const host = tracker();
  /** What stands between the programs and those they ask, and how often each was asked. */
  const outside = {
    /** Comes between Tracker's saved answer and the program that waits for it. */
    answer: Effect.void as Effect.Effect<void>,
    /** Whether nobody can say now who gets the work. */
    away: false,
    filing: 0,
    reserving: 0,
  };
  const store = yield* Ledger.pipe(
    Effect.provide(
      Memory.layer(undefined, [TicketAdmission]).pipe(
        Layer.provide(Layer.succeed(TicketAdmission, host.admission)),
      ),
    ),
  );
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
      filing: yield* pack.resolve(yield* pack.inspect(tickets, "file_ticket")),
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

  /** The original request of the step that asks, checked by the host, as Tracker binds it. */
  const origin = Effect.fnUntraced(function* (
    opened: Node.ProjectHost,
    operation: "file_ticket" | "read_ticket",
    id: Program.DeliveryId,
  ) {
    const registration = tickets + "/" + operation;
    const writer = ProgramVersion.make(installed(registration)[1]);
    const delivery = yield* ProcessLedger.currentDelivery;
    if (!delivery) return yield* Effect.die("no delivery");
    const { recipient, senders } = yield* opened.bind(registration, writer, id, start);
    const row = yield* opened.ledger.transaction((tx) =>
      Option.getOrThrow(tx.get(InboxLedger.streamOf(delivery.name), EntryId.make(id))),
    );
    const { send, to } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
    const request = { issuer: send.issuer, local: EntryId.make(send.local) };
    const scope = {
      project,
      computer: place,
      room: to.room,
      recipient,
      writer,
      sentAt: row.arrivedAt,
      request,
    };
    const door = SendDoor.of(() =>
      Result.succeed({ project, computer: place, senders, gate: { check: () => Result.void } }),
    );
    return {
      bound: { ...scope, senders },
      delivery: {
        id: Program.DeliveryId.make(child(EntryName.make(request.issuer), request.local)),
        metadata: { identity: { _tag: "stamped", senders }, tickets: { ...scope, operation } },
      },
      live: Layer.merge(Layer.succeed(Ledger, store), Layer.succeed(SendDoor, door)),
    };
  });
  const services = (opened: Node.ProjectHost) =>
    Context.make(
      FileTicket,
      FileTicket.of({
        contract: file,
        call: ({ args, id }) =>
          Effect.gen(function* () {
            const { bound, delivery, live } = yield* origin(opened, "file_ticket", id);
            const { filing } = yield* host
              .bind({ ...bound, _tag: "file_ticket", args })
              .pipe(Effect.provide(live));
            const answer = yield* filing.call({ args, ...delivery });
            outside.filing++;
            yield* outside.answer;
            return answer;
          }).pipe(Effect.orDie),
      }),
    ).pipe(
      Context.add(
        ReadTicket,
        ReadTicket.of({
          contract: read,
          call: ({ args, id }) =>
            Effect.gen(function* () {
              if (refusal) return { _tag: "failed", reason: refusal } as const;
              const { bound, delivery, live } = yield* origin(opened, "read_ticket", id);
              const { reading } = yield* host
                .bind({ ...bound, _tag: "read_ticket", args })
                .pipe(Effect.provide(live));
              return yield* reading.call({ args, ...delivery });
            }).pipe(Effect.orDie),
        }),
      ),
      // How long it is asked is not this law's either.
      Context.add(Program.AskWait, Duration.seconds(1)),
      // Who gets the work is not this law's: a free slot is enough to see that the brief came through.
      Context.add(
        Reserve,
        Reserve.of({
          contract: reserve,
          call: ({ brief }) =>
            Effect.sync(() => {
              outside.reserving++;
              return outside.away ? { _tag: "unavailable" } : { _tag: "held", brief };
            }),
        }),
      ),
    );

  /** One life of the project host, from here to the end of the scope. */
  const open = Effect.gen(function* () {
    let trusted: Node.ProjectHost | undefined;
    const runner = yield* Node.openWith(
      { file: path, computer, programs, versions, senders },
      (opened) => {
        trusted = opened;
        return Effect.as(readBy(opened.ledger), services(opened));
      },
    ).pipe(Effect.provideService(Tree, tree));
    const { ledger } = trusted!;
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
  const filed = Effect.map(
    store.transaction((tx) => tx.head("tracker/" + project).revision),
    Number,
  );
  return { open, filed, outside };
});
