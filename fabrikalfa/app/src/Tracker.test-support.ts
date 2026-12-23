import { expect } from "@effect/vitest";
import * as file from "@kalfa/fabrika/tickets/file_ticket";
import * as read from "@kalfa/fabrika/tickets/read_ticket";
import { AgentId, AgentName, HumanId, ProjectId, Sender, Sheet } from "@kalfa/identity";
import {
  child,
  EntryId,
  EntryName,
  Ledger,
  RemoteLedger,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { SendDoor, TreeRefused, type Access } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import { Journal, Process, Program } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";
import { Duration, Effect, Layer, Result, Schema, Stream } from "effect";

import { TicketAdmission, tracker } from "./Tracker.ts";

export const project = ProjectId.make("sample");
const computer = Process.Place.make("local");
export const issuer = Process.Id.make("00000000-0000-4000-8000-000000000001");
export const recipient = Process.Id.make("00000000-0000-4000-8000-000000000002");
export const agent = Sender.cases.agent.make({
  id: AgentId.make("worker"),
  actsFor: HumanId.make("owner"),
  name: AgentName.make("worker"),
});
const author = Effect.map(Sheet.make(Sheet.Label.make("member")), ({ key }) =>
  Sender.cases.command.make({ key, actsFor: HumanId.make("author") }),
);
export const request = (local: string, from = issuer) => ({
  issuer: from,
  local: EntryId.make(local),
});
export const key = (send: ReturnType<typeof request>) =>
  child(EntryName.make(send.issuer), send.local);
export const help = { title: "Help", body: "Link to support", criteria: ["Keyboard access"] };
export const plan = (text: string): typeof read.plan.Type => ({
  source: "planner",
  version: "v1",
  inputs: "inputs-1",
  result: "result-1",
  parts: [
    { text: "first" },
    {
      text: "second" + text,
      publication: { id: "p", address: "https://example.org/p", createdAt: 10, updatedAt: 11 },
    },
  ],
  corrections: [{ text: "note" + text }, { text: "correction" }],
});
export const memory = Effect.gen(function* () {
  const host = tracker();
  const ledger = yield* Ledger.pipe(
    Effect.provide(
      Memory.layer(undefined, [TicketAdmission]).pipe(
        Layer.provide(Layer.succeed(TicketAdmission, host.admission)),
      ),
    ),
  );
  return { ledger, host };
});
type Store = Effect.Success<typeof memory>;
export const wrap = (ledger: Ledger["Service"], alter: (tx: Transaction) => Transaction) =>
  Ledger.of({ ...ledger, transaction: (step) => ledger.transaction((tx) => step(alter(tx))) });

const startFile = Result.getOrThrow(
  Program.bind({ declaration: file.declaration, implementation: file.implementation }),
);
const startRead = Result.getOrThrow(
  Program.bind({ declaration: read.declaration, implementation: read.implementation }),
);
/** Ask a provider once. How long it is asked again is a law of the program package. */
export const once = Effect.provideService(Program.AskWait, Duration.zero);
export const world = Effect.fnUntraced(function* (many = true) {
  const human = yield* author;
  const senders: readonly [Sender, ...Sender[]] = many
    ? ([human, agent] as const)
    : ([human] as const);
  const origin = {
    project,
    computer,
    senders,
    room: "shared",
    recipient,
    sentAt: 123,
    writer: ProgramVersion.make("a".repeat(64)),
  };
  const denied = new Set<string>();
  const door = (who: typeof origin) =>
    SendDoor.of(() =>
      Result.succeed({
        ...who,
        gate: {
          check: (room, action) =>
            who.senders.some((s) => denied.has([s.actsFor, room, action].join("/")))
              ? Result.fail(new TreeRefused({ reason: "denied" }))
              : Result.void,
        },
      }),
    );
  const deny = (action: Access, sender: Sender = senders.at(-1)!, room = origin.room) =>
    denied.add([sender.actsFor, room, action].join("/"));
  const connect = ({ ledger, host }: Store, who = origin, proof = door(who)) => {
    const live = Layer.merge(Layer.succeed(Ledger, ledger), Layer.succeed(SendDoor, proof));
    const rows = Stream.runCollect(ledger.read("tracker/" + who.project, Revision.make(0)));
    const binding = (send: ReturnType<typeof request>) => ({ ...who, request: send });
    const delivery = (
      send: ReturnType<typeof request>,
      operation: string,
      recipient = who.recipient,
    ) => {
      const { senders: chain, ...scope } = binding(send);
      return {
        id: Program.DeliveryId.make(key(send)),
        metadata: {
          identity: { _tag: "stamped", senders: chain },
          tickets: { ...scope, recipient, operation },
        },
      };
    };
    const activate = (
      send: ReturnType<typeof request>,
      args: Parameters<typeof startFile>[0] = help,
    ) =>
      Effect.map(
        host.bind({ ...binding(send), _tag: "file_ticket", args }).pipe(Effect.provide(live)),
        (providers) => ({ ...providers, input: { args, ...delivery(send, "file_ticket") } }),
      );
    const fileTicket = Effect.fnUntraced(function* (
      send: ReturnType<typeof request>,
      args: Parameters<typeof startFile>[0] = help,
    ) {
      const { filing, input } = yield* activate(send, args);
      return yield* filing.call(input);
    });
    const wake = { _tag: "@wake", data: {} } as const;
    const runFile = Effect.fnUntraced(function* (send: ReturnType<typeof request>, args = help) {
      const { filing, input } = yield* activate(send, args);
      return yield* Stream.make(Program.deliver(wake, input)).pipe(
        startFile(args),
        Stream.runCollect,
        Effect.provideService(file.FileTicket, filing),
        once,
        Effect.provide(Journal.layerMemory),
      );
    });
    const readTicket = Effect.fnUntraced(function* (ticket: number) {
      const send = request("read");
      const args = { ticket };
      const { reading } = yield* host
        .bind({ ...binding(send), _tag: "read_ticket", args })
        .pipe(Effect.provide(live));
      return yield* reading.call({ args, ...delivery(send, "read_ticket") });
    });
    const runRead = Effect.fnUntraced(function* (ticket: number) {
      const send = request("read");
      const args = { ticket };
      const { reading } = yield* host
        .bind({ ...binding(send), _tag: "read_ticket", args })
        .pipe(Effect.provide(live));
      return yield* Stream.make(Program.deliver(wake, delivery(send, "read_ticket"))).pipe(
        startRead(args),
        Stream.runCollect,
        Effect.provideService(read.ReadTicket, reading),
        once,
        Effect.provide(Journal.layerMemory),
      );
    });
    const record = (
      send: ReturnType<typeof request>,
      ticket: number,
      expected: number,
      value = plan(""),
    ) =>
      host.recordPlan(binding(send), { ticket, expected, plan: value }).pipe(Effect.provide(live));
    return {
      rows,
      activate,
      fileTicket,
      runFile,
      readTicket,
      runRead,
      record,
      binding,
      delivery,
      live,
    };
  };
  return { connect, deny, origin, door, clear: () => denied.clear() };
});

export const story = Effect.fnUntraced(function* <E>(
  open: Effect.Effect<Store, E, import("effect").Scope.Scope>,
) {
  const { connect, deny } = yield* world();
  const send = request("R");
  const answer = [{ answer: { _tag: "filed", ticket: 7, revision: 1 } }];
  const savedPlan = plan("!");
  yield* Effect.scoped(
    Effect.gen(function* () {
      const store = yield* open;
      const first = connect(store);
      for (let n = 1; n <= 6; n++)
        expect(yield* first.fileTicket(request("first-" + n))).toMatchObject({ ticket: n });
      const cut = Ledger.of({
        ...store.ledger,
        transaction: (step) =>
          store.ledger.transaction(step).pipe(Effect.andThen(Effect.die("lost reply"))),
      });
      expect(yield* connect({ ...store, ledger: cut }).runFile(send)).toEqual([]);
      expect(yield* first.runRead(7)).toMatchObject([
        { answer: { _tag: "found", brief: { revision: 1, status: "triage" } } },
      ]);
      expect(yield* first.record(request("P"), 7, 1, savedPlan)).toMatchObject({
        _tag: "recorded",
        revision: 2,
      });
    }),
  );
  yield* Effect.scoped(
    Effect.gen(function* () {
      const next = connect(yield* open);
      expect(yield* next.runFile(send)).toEqual(answer);
      expect(yield* next.runRead(7)).toMatchObject([
        {
          answer: {
            _tag: "found",
            brief: { revision: 2, plan: { ...savedPlan, request: request("P"), accepted: 1 } },
          },
        },
      ]);
      expect(yield* next.runFile(send, { ...help, criteria: ["changed"] })).toMatchObject([
        { answer: { _tag: "rejected" } },
      ]);
      expect((yield* next.rows).slice(6)).toMatchObject([
        { body: { pending: { _tag: "create", ticket: 7, revision: 1, request: key(send) } } },
        {
          body: { pending: { _tag: "update", ticket: 7, revision: 2, request: key(request("P")) } },
        },
      ]);
      deny("read");
      expect(yield* next.runFile(send)).toEqual([]);
      expect(yield* next.runRead(7)).toEqual([]);
      expect(yield* next.runFile(request("next"))).toMatchObject([{ answer: { ticket: 8 } }]);
    }),
  );
});

const step = Schema.decodeUnknownResult(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.Literal("step_ok"),
        value: Schema.Struct({ events: Schema.optionalKey(Schema.Array(Schema.JsonObject)) }),
      }),
    }),
  }),
);
const isRefusal = Schema.is(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.Literal("step_err"),
        cmd: Schema.Struct({ _tag: Schema.Literal("step") }),
      }),
    }),
  }),
);
/** Runs a program on a journal of its own: what it gave, the events it saved, and how many of its messages it refused. */
export const journalOf = Effect.fnUntraced(function* <A, E, R>(
  program: string,
  run: Effect.Effect<A, E, R>,
) {
  const ledger = yield* RemoteLedger.pipe(Effect.provide(Memory.layer()));
  const journal = JournalLedger.layer().pipe(Layer.provide(Layer.succeed(RemoteLedger, ledger)));
  const outputs = yield* run.pipe(once, Effect.provide(journal));
  const rows = yield* Stream.runCollect(ledger.read("journal/" + program, Revision.make(0)));
  const events = rows.flatMap(({ body }) => {
    const saved = step(body);
    return Result.isSuccess(saved) ? (saved.success.record.msg.value.events ?? []) : [];
  });
  return { outputs, events, refused: rows.filter(({ body }) => isRefusal(body)).length };
});
/** The same, without the count. */
export const runWithJournal = <A, E, R>(program: string, run: Effect.Effect<A, E, R>) =>
  Effect.map(journalOf(program, run), ({ outputs, events }) => ({ outputs, events }));
