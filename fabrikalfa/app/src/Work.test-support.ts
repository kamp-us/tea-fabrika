import { expect } from "@effect/vitest";
import * as assign from "@kalfa/fabrika/tickets/assign_ticket";
import { type brief } from "@kalfa/fabrika/tickets/read_ticket";
import * as unassign from "@kalfa/fabrika/tickets/unassign_ticket";
import { EntryId, type Ledger, Revision } from "@kalfa/ledger";
import { Journal, Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema, Stream } from "effect";

import { key, memory, request, world } from "./Tracker.test-support.ts";

type Brief = typeof brief.Type;
type Origin = Effect.Success<ReturnType<typeof world>>["origin"];
type Store = Effect.Success<typeof memory>;
type Actor = {
  name: typeof Process.Name.Type;
  id: typeof Process.Id.Type;
  pid: typeof Process.Pid.Type;
};
const actor = (path: string, n: number): Actor => ({
  name: Process.Name.make(path),
  id: Process.Id.make("00000000-0000-4000-8000-" + String(n).padStart(12, "0")),
  pid: Process.Pid.make("pid-" + n),
});
export const fact = (ledger: Ledger["Service"], who: Actor, body: Schema.JsonObject) =>
  ledger.append(
    ProcessLedger.streamOf(who.name),
    EntryId.make(String(body._tag) + ":" + String(body.pid ?? who.id)),
    { type: String(body._tag), body },
  );

export const startJob = Effect.fnUntraced(function* (
  store: Store,
  origin: Origin,
  n: number,
  program = "plan",
  work = "land",
  options: { reuse?: string; exhaustion?: "hold" | "room" | "end" } = {},
) {
  const root = actor("root", 9);
  const room = actor("rooms/1", 10);
  const owner = actor(options.reuse ?? "steps/" + room.id + "/" + n, n);
  const helper = actor("flow/" + owner.id + "/0", n + 1);
  const step = actor("flow/" + helper.id + "/1", n + 2);
  const other = actor("flow/" + owner.id + "/2", n + 3);
  const assignment = actor("flow/" + owner.id + "/3", n + 4);
  const launch = Effect.fnUntraced(function* (
    who: Actor,
    parent: Actor,
    entry: string,
    args?: Schema.Json,
  ) {
    const common = {
      process: who.name,
      id: who.id,
      place: origin.computer,
      program: entry,
      journal: who.name + "#" + who.id,
      parent: { id: parent.id, pid: parent.pid, process: parent.name },
    };
    yield* fact(store.ledger, who, {
      ...common,
      _tag: "starting",
      version: origin.writer,
      room: origin.room,
      shutdown: 1,
      ...(who === owner && options.exhaustion
        ? { restart: { waits: [], exhaustion: options.exhaustion } }
        : {}),
      request: JSON.stringify([parent.id, who.id]),
      ...(args ? { args } : entry.endsWith("assign_ticket") ? {} : { role: "flow" }),
    });
    const ready = (pid = who.pid) => fact(store.ledger, who, { ...common, _tag: "started", pid });
    yield* ready();
    return ready;
  });
  if (
    (yield* store.ledger.transaction((tx) => tx.head(ProcessLedger.streamOf(room.name))))
      .revision === 0
  )
    yield* launch(room, root, "/bin/flow");
  const restart = yield* launch(owner, room, "/packs/fabrika/" + program);
  const send = request("room-start-" + n);
  const to = { name: room.name, id: room.id, computer: origin.computer, room: origin.room };
  yield* store.ledger.append("os/steps", key(send), {
    type: "decision",
    body: {
      to,
      send,
      entry: key(send),
      senders: origin.senders,
      result: { _tag: "started", to: { ...to, name: owner.name, id: owner.id } },
    },
    metadata: { identity: { _tag: "stamped", senders: origin.senders } },
  });
  yield* launch(helper, owner, "/packs/fabrika/work/pickup");
  yield* launch(step, helper, "/packs/fabrika/work/reserve", { work });
  yield* launch(other, owner, "/packs/fabrika/work/reserve", { work });
  yield* launch(assignment, owner, "/packs/fabrika/tickets/assign_ticket");
  return { owner, step, helper, assignment, other, restart, work };
});
type Job = Effect.Success<ReturnType<typeof startJob>>;
export const setup = Effect.fnUntraced(function* (many = true, store?: Store) {
  const env = yield* world(many);
  const db = store ?? (yield* memory);
  const api = env.connect(db);
  yield* api.fileTicket(request("file"));
  const read = Effect.fnUntraced(function* (ticket = 1) {
    const [found] = yield* api.runRead(ticket);
    if (!found?.answer || !("brief" in found.answer)) return yield* Effect.die("missing");
    return found.answer.brief;
  });
  return { ...env, api, db, read, before: yield* read() };
});
const give = Result.getOrThrow(
  Program.bind({ declaration: assign.declaration, implementation: assign.implementation }),
);
type Assign =
  | typeof assign.assign.input.fields.change.cases.assign.Type
  | { readonly _tag: "if_empty"; readonly brief: Brief };
type Write = Assign | typeof unassign.unassign.input.fields.change.Type;
export const operations = (
  env: Effect.Success<ReturnType<typeof world>>,
  db: Store,
  origin = env.origin,
  proof = env.door(origin),
) => {
  const { delivery, binding, live } = env.connect(db, origin, proof);
  const source = (job: Job, step: Actor, value: Brief) => ({
    id: job.owner.id,
    step: step.name,
    project: origin.project,
    ticket: value.ticket,
    revision: value.revision,
  });
  const take = Effect.fnUntraced(function* (
    local: string,
    job: Job,
    brief: Brief,
    step = job.step,
  ) {
    const send = request(local, step === job.step ? job.helper.id : job.owner.id);
    const activation = {
      ...binding(send),
      recipient: step.id,
      _tag: "reserve",
      job: source(job, step, brief),
      args: { work: job.work },
      brief,
    } as const;
    const { reserving } = yield* db.host.bind(activation).pipe(Effect.provide(live));
    const input = { ...delivery(send, "reserve", step.id), brief, args: activation.args };
    return yield* reserving.call(input);
  });
  const prepare = Effect.fnUntraced(function* (local: string, change: Assign, job?: Job) {
    const send = request(local, job?.owner.id);
    const recipient = job?.assignment.id ?? origin.recipient;
    const scope = { ...binding(send), recipient };
    const activation = {
      ...scope,
      _tag: "assign_ticket",
      change,
      ...(job && "brief" in change ? { job: source(job, job.assignment, change.brief) } : {}),
    } as const;
    const { assigning } = yield* db.host.bind(activation).pipe(Effect.provide(live));
    const input = { ...delivery(send, "assign_ticket", recipient), change };
    return { assigning, input, activation };
  });
  const edit = Effect.fnUntraced(function* (local: string, change: Write) {
    if ("brief" in change || "assignee" in change) {
      const { assigning, input } = yield* prepare(local, change);
      const answer = yield* assigning.call(input);
      if (answer._tag !== "assigned") return answer;
      // The brief is the ticket as this change left it. The saved result has only its numbers.
      const { brief, ...numbers } = answer;
      const { ticket, revision, assignee } = brief;
      expect({ _tag: "assigned", ticket, revision, assignee }).toEqual(numbers);
      return numbers;
    }
    const send = request(local);
    const { unassigning } = yield* db.host
      .bind({ ...binding(send), _tag: "unassign_ticket", change })
      .pipe(Effect.provide(live));
    return yield* unassigning.call({ ...delivery(send, "unassign_ticket"), change });
  });
  const deliver = Effect.fnUntraced(function* (
    local: string,
    job: Job,
    brief: Brief,
    recover = false,
  ) {
    const { assigning, input } = yield* prepare(local, { _tag: "if_empty", brief }, job);
    const message = Program.deliver({ _tag: "if_empty", data: { brief } } as const, input);
    return yield* (recover ? Stream.empty : Stream.make(message)).pipe(
      give(),
      Stream.runCollect,
      Effect.provideService(assign.AssignTicket, assigning),
    );
  });
  const land = (local: string, job: Job, brief: Brief) =>
    deliver(local, job, brief).pipe(Effect.provide(Journal.layerMemory));
  const slot = (ticket = 1, work = "land") => ({ project: origin.project, ticket, work });
  const current = (ticket = 1, work = "land") =>
    db.ledger
      .transaction((tx) => db.host.current(tx, slot(ticket, work)))
      .pipe(Effect.flatMap(Effect.fromResult), Effect.map(Option.getOrUndefined));
  const rows = Stream.runCollect(
    db.ledger.read("reservations/" + origin.project, Revision.make(0)),
  );
  return { take, prepare, edit, deliver, land, current, slot, rows };
};
export const member = { _tag: "human", id: "member" } as const;
export const empty = { assignmentVersion: 1 };
export const trace = Effect.fnUntraced(function* <E>(
  open: Effect.Effect<Store, E, import("effect").Scope.Scope>,
) {
  const env = yield* world();
  const state = yield* Effect.scoped(
    Effect.gen(function* () {
      const store = yield* open;
      const api = env.connect(store);
      for (let n = 1; n <= 7; n++) yield* api.fileTicket(request("file-" + n));
      const [value] = yield* api.runRead(7);
      if (!value?.answer || !("brief" in value.answer)) return yield* Effect.die("missing");
      const before = value.answer.brief;
      const a = yield* startJob(store, env.origin, 20);
      const b = yield* startJob(store, env.origin, 30, "build");
      const op = operations(env, store);
      expect(yield* op.take("a", a, before)).toEqual({ _tag: "held", brief: before });
      expect(yield* op.take("b", b, before)).toMatchObject({ _tag: "busy" });
      yield* op.edit("member", { _tag: "assign", ticket: 7, expected: empty, assignee: member });
      expect(yield* op.land("start", a, before)).toMatchObject([
        { answer: { _tag: "kept", brief: { assignee: member } } },
      ]);
      const pid = Process.Pid.make("restarted");
      yield* fact(store.ledger, a.owner, {
        _tag: "exited",
        pid: a.owner.pid,
        down: true,
        reason: { _tag: "defect", class: "failure" },
      });
      yield* fact(store.ledger, a.owner, { _tag: "owed", pid: a.owner.pid });
      yield* a.restart(pid);
      const translation = yield* startJob(store, env.origin, 40, "translate", "translate");
      expect(yield* op.take("translate", translation, before)).toEqual({
        _tag: "held",
        brief: before,
      });
      return { a, b, before, pid };
    }),
  );
  yield* Effect.scoped(
    Effect.gen(function* () {
      const store = yield* open;
      const op = operations(env, store);
      const { a, b, before, pid } = state;
      expect(yield* op.current(7)).toMatchObject({ holder: a.owner.id, version: 1 });
      yield* fact(store.ledger, a.owner, {
        _tag: "exited",
        pid,
        reason: { _tag: "killed" },
      });
      expect(yield* op.take("new", b, before)).toMatchObject({ _tag: "held" });
      expect(yield* op.take("a", a, before)).toEqual({ _tag: "held", brief: before });
      expect(yield* op.take("b", b, before)).toMatchObject({ _tag: "busy" });
      const latest = (yield* op.current(7))!;
      expect(latest).toMatchObject({ holder: b.owner.id, version: 2 });
      for (const stale of [
        { ...latest, holder: a.owner.id },
        { ...latest, version: 1 },
      ])
        expect(
          yield* store.ledger
            .transaction((tx) => store.host.release(tx, stale))
            .pipe(Effect.flatMap(Effect.fromResult)),
        ).toBe(false);
      expect(yield* op.current(7)).toEqual(latest);
      expect(yield* env.connect(store).runRead(7)).toMatchObject([
        { answer: { brief: { assignee: member, revision: 2 } } },
      ]);
    }),
  );
});
