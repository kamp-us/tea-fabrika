import type { Sender } from "@kalfa/identity";
import { STREAM as members } from "@kalfa/identity/ledger";
import { EntryId, type Failure, type Refusal, type Transaction } from "@kalfa/ledger";
import { STREAM as grants } from "@kalfa/permissions/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { type Array, type Context, Effect, Equal, Option, Result, Schema } from "effect";

import {
  connectionsOf,
  type End,
  endOf,
  endsOf,
  inspect,
  journalOf,
  type Live,
  liveOf,
  type Room,
  savedOf,
  standing,
} from "./Connections.ts";
import type { Edge } from "./ConnectionWords.ts";
import { registration } from "./Pause.ts";
import { Current, local, type Occurrence, pick, Saved, ScriptAction } from "./ScriptDecision.ts";
import type { ScriptHost } from "./ScriptRunner.ts";
import { current, stamp } from "./Send.ts";
import { stream as tree } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
type To = End["to"];
const empty: Saved = {
  children: [],
  activation: {},
  progress: [],
  actions: [],
  counts: [],
  reviews: [],
};
interface Found {
  /** The streams this answer rests on. While none of them grows, "nothing" stays true. */
  readonly streams: readonly string[];
  /** There is work for a look. This names it: the same work at the same saved state, whoever asks. */
  readonly id?: Program.DeliveryId;
  /** Why to look again even when no stream grows: something could not be read now, or a send waits for its step to be back. */
  readonly blocked?: string;
  readonly state: Saved;
  readonly live: readonly Live[];
  readonly ends: ReadonlyMap<Id, End>;
  readonly event?: Occurrence;
  readonly review?: Saved["actions"][number];
}
const nameOf = ({ event }: Occurrence) =>
  ProcessLedger.Event.guards.ended(event) ? "ended" : event.name;
const heard = ({ from, cap }: Edge) => [from, ...(cap?.refill ? [cap.refill] : [])];
const before = (
  a: Pick<Occurrence, "position" | "index">,
  b: Pick<Occurrence, "position" | "index">,
) => a.position < b.position || (a.position === b.position && a.index < b.index);

/** Whether an owed send can be settled now: its step takes it, or is gone and the send is refused. A step between two lives keeps it waiting. */
function settles(
  tx: Transaction,
  { executable }: Room,
  { to, local: key }: Saved["actions"][number],
) {
  const there = current(tx, to);
  if (!there) return local("owed-gone", key);
  const { fate, started } = there.life;
  // Each life of the step is news of its own: the one before may have broken off again before the room could look.
  return fate._tag === "down" || !executable(there.holder)
    ? undefined
    : local("owed-" + started!.pid, key);
}
/**
 * The oldest event a live connection of this room has not taken, and what the room still owes: a review that waits for earlier results, and
 * sends whose recipient was not there. It only reads the Ledger. Events from `until` on wait for a later look: a line the flow has not
 * answered yet can stand before them.
 */
export const oldest = Effect.fnUntraced(function* (
  room: Room,
  flow: To,
  until = Number.MAX_SAFE_INTEGER,
): Effect.fn.Return<Found, Failure | Refusal> {
  const seen = yield* room.ledger.transaction((tx) => {
    const { original } = registration(tx, flow);
    const program = original && room.executable(original);
    if (!original || !program) throw new Error("missing room flow");
    const live = liveOf(tx, room, flow);
    const ends = new Map<Id, End>();
    for (const end of live.flatMap(({ edge }) => endsOf(edge))) {
      const found = ends.has(end.id) ? undefined : endOf(tx, room, flow, end);
      if (found) ends.set(end.id, found);
    }
    // What one connection cannot take now must stay for it, so no other one may pass on the same source's events.
    const held = new Set(
      live
        .filter(({ edge, settled }) => !settled || endsOf(edge).some((e) => !ends.get(e.id)?.found))
        .flatMap(({ edge }) => heard(edge).map(({ id }) => id)),
    );
    const sources = new Set(live.flatMap(({ edge }) => heard(edge).map(({ id }) => id)));
    const reads = [...sources].map((id) => {
      const { found, to } = ends.get(id) ?? {};
      if (!found || !to || held.has(id)) return { id, read: Effect.succeedNone };
      const source = { ...found, name: to.name, id, owner: flow.id };
      return { id, read: ProcessLedger.publications(tx, source) };
    });
    const steps = (step: Program.DeliveryId) =>
      ProcessLedger.readStepPosition(tx, flow.name, flow.id, step);
    const own = [connectionsOf(flow.id), members, grants, tree, journalOf(original)];
    const theirs = [...ends.values()].flatMap(({ to, start }) => [
      ProcessLedger.streamOf(to.name),
      ...(sources.has(to.id) ? [journalOf(start)] : []),
    ]);
    const streams = [...new Set([...own, ...theirs])];
    return { live, ends, reads, steps, streams, state: savedOf(tx, original, program) };
  });
  const { live, ends, streams } = seen;
  const read = yield* seen.state;
  if (Option.isNone(read))
    return { blocked: "unverified " + flow.id, streams, state: empty, live, ends };
  const { state, turn } = read.value ?? { state: empty, turn: Program.DeliveryId.make(flow.id) };
  const [request] = state.reviews;
  const asked = request && (yield* seen.steps(request.step));
  let blocked = asked && Option.isNone(asked) ? "request " + flow.id : undefined;
  let next: Occurrence | undefined;
  for (const { id, read } of seen.reads) {
    const view = yield* read;
    if (Option.isNone(view)) blocked = "unverified " + id;
    for (const event of Option.isNone(view) ? [] : view.value.events) {
      const prior = state.progress.find((point) => point.source === event.source);
      if (event.position >= until || (prior && !before(prior, event))) continue;
      if (!takers(live, event).length || (next && !before(event, next))) continue;
      next = event;
    }
  }
  const early = asked && Option.isSome(asked) && next && next.position >= asked.value;
  const event = early ? undefined : next;
  const review = !event && !blocked && request ? request.action : undefined;
  const owed = yield* room.ledger.transaction((tx) =>
    state.actions.map((action) => ({ to: action.to.id, ready: settles(tx, room, action) })),
  );
  const waits = owed.find(({ ready }) => !ready);
  blocked ??= waits && "owed " + waits.to;
  const id = event
    ? local(`news-${event.source}-${event.revision}-${event.index}`, turn)
    : review
      ? local("review", turn)
      : owed.find(({ ready }) => ready)?.ready;
  return {
    ...(id && { id }),
    ...(blocked && { blocked }),
    streams,
    state,
    live,
    ends,
    ...(event && { event }),
    ...(review && { review }),
  };
});
/** The connections that were there before this event, and that it fires or refills. */
const takers = (live: readonly Live[], event: Occurrence) =>
  live.filter(
    ({ edge, since }) =>
      since < event.position &&
      heard(edge).some(({ id, event: name }) => id === event.source && name === nameOf(event)),
  );

const Decided = Schema.NullOr(
  Schema.Struct({ state: Saved, sends: Schema.Array(ScriptAction), refused: Schema.Boolean }),
);
const together = (senders: readonly Sender[], more: Array.NonEmptyReadonlyArray<Sender>) => {
  const rest = more.filter((sender) => !senders.some((one) => Equal.equals(one, sender)));
  return { identity: { _tag: "stamped", senders: [...senders, ...rest] } };
};
/** Take at most one event. Everything it starts is on the journal before anything is sent, so a turn run again sends the same. */
const decide = (room: Room, flow: To) =>
  Tool.make("room-look", {
    parameters: Schema.Struct({ until: Schema.Int }),
    success: Decided,
    execute: Effect.fnUntraced(function* ({ until }) {
      const {
        state: found,
        live,
        ends,
        event,
        review,
      } = yield* oldest(room, flow, until).pipe(Effect.orDie);
      const state: Saved = { ...found, actions: [] };
      if (review)
        return {
          state: { ...state, reviews: state.reviews.slice(1) },
          sends: [review],
          refused: false,
        };
      if (!event) return null;
      const ids = [...ends.keys()];
      const contributors = new Map<number, Live["contributors"]>(
        live.map((item) => [item.number, item.contributors]),
      );
      const routes = takers(live, event).flatMap(({ edge, number }) => {
        const own = [...new Set(endsOf(edge).map(({ id }) => id))];
        const at = (slot: number) => ids.indexOf(own[slot]!);
        return Result.getOrThrow(inspect([edge], ends)).routes.map((route) => ({
          ...route,
          line: number,
          source: at(route.source),
          ...(route.send ? { send: { ...route.send, slot: at(route.send.slot) } } : {}),
          ...(route.limit
            ? {
                limit: {
                  ...route.limit,
                  ...(route.limit.refill
                    ? { refill: { ...route.limit.refill, source: at(route.limit.refill.source) } }
                    : {}),
                },
              }
            : {}),
        }));
      });
      const fresh = live.flatMap(({ number, edge }) =>
        edge.cap ? [{ line: number, remaining: Number(edge.cap.count) }] : [],
      );
      const counts = fresh.map((one) => state.counts.find((c) => c.line === one.line) ?? one);
      const sources = new Set(live.flatMap(({ edge }) => heard(edge).map(({ id }) => id)));
      const senders = ProcessLedger.Event.guards.ended(event.event)
        ? undefined
        : Option.getOrUndefined(stamp(event.metadata.identity))?.senders;
      const slots = [...ends.values()].map(({ found }) => ({ declaration: found!.declaration }));
      const { next } = yield* pick(
        flow.id,
        {
          ...state,
          counts,
          children: [...ends.values()].map(({ to }) => to),
          progress: state.progress.filter((point) => sources.has(point.source)),
        },
        { routes, slots, questions: [] },
        event,
        ids.indexOf(event.source),
        ({ line }) => together(senders ?? [], contributors.get(line)!),
      );
      const chosen = next();
      // Whoever caused the event has to have kept use since then, or what it starts is refused for good.
      const kept =
        ProcessLedger.Event.guards.ended(event.event) ||
        (senders !== undefined &&
          (yield* room.ledger
            .transaction((tx) => standing(tx, room, flow, senders, event.position))
            .pipe(Effect.orDie)) === "allowed");
      return kept
        ? { state: { ...chosen, actions: [] }, sends: chosen.actions, refused: false }
        : {
            state: { ...chosen, actions: [], reviews: state.reviews },
            sends: chosen.choice!.sends,
            refused: true,
          };
    }),
  });

/** What the host does for a script, and the one send a room needs beside it. */
export interface Rooming extends Context.Service.Shape<typeof ScriptHost> {
  /**
   * Send one action, without waiting for a recipient that is not there: false, and the same action can be offered again. `refused` saves
   * the refusal of a send whose sender lost access before it was offered.
   */
  readonly offer: (
    issuer: Id,
    action: typeof ScriptAction.Type,
    refused: boolean,
  ) => Effect.Effect<boolean>;
}
/** One look: offer again what the room owes, then take the oldest event. A look that finds nothing decides nothing. */
export const look = Effect.fnUntraced(function* (room: Room, { offer }: Rooming) {
  const delivery = yield* ProcessLedger.currentDelivery;
  const id = yield* ProcessLedger.Recipient;
  if (!delivery || !id) return yield* Effect.die("missing room flow");
  const { name } = delivery;
  const { flow, until } = yield* room.ledger
    .transaction((tx) => {
      const { original } = registration(tx, { name, id });
      const mail = Option.getOrThrow(tx.get(InboxLedger.streamOf(name), EntryId.make(delivery.id)));
      const { place: computer, room: at } = original!;
      return { flow: { name, id, computer, room: at! }, until: mail.position };
    })
    .pipe(Effect.orDie);
  const prior = yield* Current;
  const decided = yield* decide(room, flow)({ until });
  const owed = [];
  for (const action of prior?.actions ?? [])
    if (!(yield* offer(id, action, false))) owed.push(action);
  for (const action of decided?.sends ?? [])
    if (!(yield* offer(id, action, decided!.refused))) owed.push(action);
  const state = decided?.state ?? prior;
  if (state && (decided || owed.length !== state.actions.length))
    yield* Current.set({ ...state, actions: owed });
});
