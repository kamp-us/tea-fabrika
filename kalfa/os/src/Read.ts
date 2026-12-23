import { type HumanId, type Project, ProjectId, type Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import {
  Access,
  browse,
  Detail,
  type Directory,
  Entry,
  RoomDoor,
  RoomId,
  TreeRefused,
} from "@kalfa/kernel";
import { type Ledger, Position, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Array, Effect, Equal, Result, Schema } from "effect";

import { current, door, hostOf, isHere, present, Reader, readersOf } from "./Access.ts";
import { changes, layout, rows, strict, take, unavailable } from "./TreeLedger.ts";

export const Read = Schema.Struct({
  project: ProjectId,
  computer: Process.Place,
  room: RoomId,
  route: Schema.NonEmptyArray(RoomId),
  readers: Schema.NonEmptyArray(Reader),
  since: Position,
});
export type Read = typeof Read.Type;
export const Listing = Schema.Struct({
  read: Read,
  entries: Schema.Array(Entry),
  rooms: Schema.Array(Detail),
});

const ended = () => new TreeRefused({ reason: "ended" });
const unauthenticated = () => new TreeRefused({ reason: "unauthenticated" });
const read = Schema.decodeUnknownResult(Read, strict);
const check = Schema.decodeUnknownResult(Schema.Tuple([RoomId, Access]), strict);

/** The transaction owns the point at which membership and room access are checked. */
export function access(
  tx: Pick<Transaction, "read" | "head">,
  project: ProjectId,
  senders: Array.NonEmptyReadonlyArray<Sender>,
) {
  const readers = readersOf(senders);
  return Result.gen(function* () {
    const members = yield* rows(tx, Identity.STREAM);
    const data = yield* changes(tx);
    const all = [...members, ...data].sort((a, b) => a.position - b.position);
    let at = 0;
    const state = layout();
    let now: Project | undefined;
    let joined: Position | undefined;
    // Since when each person has been here without a break. Their folder is closed to everybody while they are not.
    const stays = new Map<HumanId, Position>();
    for (const row of all) {
      if (row.position <= at) return yield* Result.fail(unavailable());
      at = row.position;
      if (row.stream === Identity.STREAM) {
        now = yield* take(now, row);
        // Stable members can change devices without interrupting a read.
        joined = present(now, readers) ? (joined ?? row.position) : undefined;
        for (const { id } of now.humans)
          if (!isHere(now, id)) stays.delete(id);
          else if (!stays.has(id)) stays.set(id, row.position);
      } else {
        if (!now) return yield* Result.fail(unavailable());
        yield* state.advance(row, now.id);
      }
    }
    const live = now;
    if (!live || live.id !== project || !joined || !senders.every((s) => current(live, s)))
      return yield* Result.fail(unauthenticated());
    return {
      project: live,
      view: state.view,
      grants: state.grants,
      gate: door(state.view, state.grants, readers, live),
      data,
      joined,
      stays,
    };
  });
}

/** The own room of this person's agent of this name, or nothing while there is none. */
export const agentRoom = (view: Directory, human: HumanId, name: string) =>
  ["users", human, "agents", name].reduce<string | undefined>(
    (at, step, index) => (index === 0 ? step : at && view.rooms.get(at)?.entries.get(step)?.id),
    undefined,
  );

export function proof(
  {
    view,
    data,
    joined,
    stays,
  }: Pick<Result.Result.Success<ReturnType<typeof access>>, "view" | "data" | "joined" | "stays">,
  room: string,
  project: ProjectId,
  computer: typeof Process.Place.Type,
  readers: Read["readers"],
) {
  return Result.gen(function* () {
    const path = view.route(room);
    if (!Array.isArrayNonEmpty(path)) return yield* Result.fail(unavailable());
    const prefix = layout();
    let since: Position | undefined = prefix.view.rooms.has(room) ? joined : undefined;
    // The route is stable by id. Replay only the tree and grants, retaining one prefix.
    for (const row of data) {
      yield* prefix.advance(row, project);
      const ask = door(prefix.view, prefix.grants, readers);
      if (!path.every((id) => Result.isSuccess(ask.check(id, "read")))) since = undefined;
      else since ??= row.position;
    }
    const host = hostOf(prefix.view, prefix.grants, room);
    const open = host === undefined ? joined : stays.get(host);
    if (since === undefined || open === undefined) return yield* Result.fail(unavailable());
    const value = {
      project,
      computer,
      room,
      route: path,
      readers: structuredClone(readers),
      since: Position.make(Math.max(since, joined, open)),
    };
    return value;
  });
}

export function reader(
  ledger: Ledger["Service"],
  project: ProjectId,
  computer: typeof Process.Place.Type,
  senders: Array.NonEmptyReadonlyArray<Sender>,
) {
  const readers = readersOf(senders);
  const snapshot = (tx: Transaction) => access(tx, project, senders);
  const load = ledger
    .transaction((tx) => Result.try({ try: () => snapshot(tx), catch: unavailable }))
    .pipe(
      Effect.mapError(unavailable),
      Effect.flatMap(Effect.fromResult),
      Effect.flatMap(Effect.fromResult),
    );
  const list = Effect.fnUntraced(function* (target: string | Read) {
    const { view, gate, data, joined, stays } = yield* load;
    const shown = yield* browse(view, target).pipe(
      Effect.provideService(RoomDoor, gate),
      Effect.mapError((e) => (typeof target !== "string" && e.reason === "denied" ? ended() : e)),
    );
    const { room, entries, rooms } = shown;
    const value = yield* Effect.fromResult(
      proof({ view, data, joined, stays }, room, project, computer, readers),
    );
    if (typeof target !== "string" && !Equal.equals(value, target)) return yield* ended();
    return { read: value, entries, rooms };
  });
  /** Whether these senders may start a job in the room. */
  const run = Effect.fnUntraced(function* (room: string) {
    const { gate } = yield* load;
    return yield* Effect.fromResult(gate.run(room));
  });
  return {
    run,
    open: (path: string) =>
      typeof path === "string" ? list(path) : Effect.fail(new TreeRefused({ reason: "invalid" })),
    resume: (input: unknown) =>
      Result.match(read(input), {
        onSuccess: list,
        onFailure: () => Effect.fail(new TreeRefused({ reason: "invalid" })),
      }),
    check: (room: string, action: Access) =>
      Effect.gen(function* () {
        if (Result.isFailure(check([room, action])))
          return yield* new TreeRefused({ reason: "invalid" });
        const { gate } = yield* load;
        return yield* Effect.fromResult(gate.check(room, action));
      }),
  };
}
