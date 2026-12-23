import type { Sender } from "@kalfa/identity";
import { STREAM as members } from "@kalfa/identity/ledger";
import { type Failure, type Refusal, type Transaction } from "@kalfa/ledger";
import { STREAM as grants } from "@kalfa/permissions/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  type Array,
  type Context,
  Effect,
  Equal,
  Option,
  Result,
  Schema,
  type Scope,
} from "effect";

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
  targetsOf,
} from "./Connections.ts";
import type { Edge } from "./ConnectionWords.ts";
import { leaving } from "./Disconnect.ts";
import { registration } from "./Pause.ts";
import {
  aliasOf,
  Current,
  local,
  type Occurrence,
  oldestUnhandled,
  pick,
  Saved,
  ScriptAction,
} from "./ScriptDecision.ts";
import { lostAccess, type ScriptHost } from "./ScriptRunner.ts";
import { current, stamp } from "./Send.ts";
import { rows, stream as tree } from "./TreeLedger.ts";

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
type Routes = Result.Result.Success<ReturnType<typeof inspect>>["routes"];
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
  /** The connections that take the event, each with its line as a check reads it. */
  readonly taken: readonly (Live & { readonly routes: Routes })[];
  readonly review?: Saved["actions"][number];
  /** In whose name the flow is asked to do this work. They all may use the room now. Without them there is no `id`. */
  readonly behind?: Live["contributors"];
}
/** One word of a step, by its place in the project's order. */
type Word = Pick<Occurrence, "source" | "position" | "index"> & { readonly name: string };
const wordOf = ({ source, position, index, event }: Occurrence): Word => ({
  source,
  position,
  index,
  name: ProcessLedger.Event.guards.ended(event) ? "ended" : event.name,
});
const heard = ({ from, cap }: Edge) => [from, ...(cap?.refill ? [cap.refill] : [])];
const before = (
  a: Pick<Occurrence, "position" | "index">,
  b: Pick<Occurrence, "position" | "index">,
) => a.position < b.position || (a.position === b.position && a.index < b.index);

const sendersOf = ({ metadata }: Saved["actions"][number]) =>
  Option.getOrUndefined(stamp(metadata.identity))?.senders ?? [];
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
const Spoken = Schema.Struct({ name: Schema.String });
const Said = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        value: Schema.Struct({
          events: Schema.Array(Schema.Union([Spoken, Schema.Struct({ event: Spoken })])),
        }),
      }),
    }),
  }),
);
/** The words of a step that cannot be read as its program would. They show what may still wait, and are never sent on. */
function unproved(tx: Transaction, { start }: End): Word[] {
  const all = (stream: string) => Result.getOrElse(rows(tx, stream), () => []);
  const source = start.id;
  return [
    ...all(journalOf(start)).flatMap(({ body, position }) =>
      Option.match(Said(body), {
        onNone: () => [],
        onSome: ({ record }) =>
          record.msg.value.events.map((word, index) => {
            const { name } = "event" in word ? word.event : word;
            return { source, position, index, name };
          }),
      }),
    ),
    ...all(ProcessLedger.streamOf(start.process)).flatMap(({ type, position }) =>
      ["exited", "ended", "released"].includes(type)
        ? [{ source, position, index: 0, name: "ended" }]
        : [],
    ),
  ];
}

/**
 * The oldest event a live connection of this room has not taken, and what the room still owes: a review that waits for earlier results, and
 * sends whose recipient was not there. It only reads the Ledger. A step it cannot read now holds the connections that name it, and no
 * others. A turn gives its own message, and then no connection that a waiting `disconnect` names takes anything more.
 */
export const oldest = Effect.fnUntraced(function* (
  room: Room,
  flow: To,
  turnOf?: Program.DeliveryId,
): Effect.fn.Return<Found, Failure | Refusal> {
  // Nothing may read with `tx` once its transaction is over: each read is taken here, and only worked out below.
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
    const sources = new Set(live.flatMap(({ edge }) => heard(edge).map(({ id }) => id)));
    const reads = [...sources].flatMap((id) => {
      const { found, to } = ends.get(id) ?? {};
      if (!found || !to) return [];
      const given = room.executable.given(found.program);
      const source = { ...found, name: to.name, id, owner: flow.id, given };
      return [{ id, read: ProcessLedger.publications(tx, source) }];
    });
    const own = [connectionsOf(flow.id), members, grants, tree, journalOf(original)];
    const theirs = [...ends.values()].flatMap(({ to, start }) => [
      ProcessLedger.streamOf(to.name),
      ...(sources.has(to.id) ? [journalOf(start)] : []),
    ]);
    const streams = [...new Set([...own, ...theirs])];
    const off = turnOf ? leaving(tx, flow, turnOf) : undefined;
    return { live, off, ends, reads, streams, state: savedOf(tx, original, program) };
  });
  const { live, ends, streams } = seen;
  const read = yield* seen.state;
  if (Option.isNone(read))
    return { blocked: "unverified " + flow.id, streams, state: empty, live, ends, taken: [] };
  const { state, turn } = read.value ?? { state: empty, turn: Program.DeliveryId.make(flow.id) };
  const views = new Map<Id, readonly Occurrence[]>();
  for (const { id, read } of seen.reads) {
    const view = yield* read;
    if (Option.isSome(view)) views.set(id, view.value.events);
  }
  /** Whether a connection was there before this word, hears it and has not taken it. */
  const takes = ({ edge, since, number }: Live, word: Word) => {
    const last = state.progress.find(({ line }) => line === number);
    return (
      since < word.position &&
      !(last && !before(last, word)) &&
      heard(edge).some(({ id, event }) => id === word.source && event === word.name)
    );
  };
  const whole = ({ edge, settled }: Live) =>
    settled &&
    endsOf(edge).every(({ id }) => ends.get(id)?.found) &&
    heard(edge).every(({ id }) => views.has(id));
  const staying = live.filter(({ number }) => !seen.off?.has(number));
  /** The routes of each line that can take its words now, or why it cannot. It waits then, and holds no other line back. */
  const lines = new Map<number, Routes>();
  const wrong = new Map<number, string>();
  for (const item of staying.filter(whole)) {
    const words = heard(item.edge).flatMap(({ id }) => views.get(id)!.map(wordOf));
    const read = words.some((word) => takes(item, word)) && inspect([item.edge], ends);
    if (!read || Result.isSuccess(read)) lines.set(item.number, read ? read.success.routes : []);
    else wrong.set(item.number, `line ${item.number}: ${read.failure.explanation}`);
  }
  const ready = staying.filter(({ number }) => lines.has(number));
  const held = staying.filter((item) => !ready.includes(item));
  // What is past a connection's own place is worked out above, so no source has one here.
  const next = oldestUnhandled(
    [...views.values()].flat().filter((event) => ready.some((item) => takes(item, wordOf(event)))),
    [],
  );
  const rest = yield* room.ledger.transaction((tx) => ({
    owed: state.actions.map((action) => ({ action, ready: settles(tx, room, action) })),
    asked: state.reviews.map(({ step }) =>
      ProcessLedger.readStepPosition(tx, flow.name, flow.id, step),
    ),
    waits: held.flatMap((item) => {
      const words = heard(item.edge).flatMap(({ id }) => {
        const end = ends.get(id);
        return views.get(id)?.map(wordOf) ?? (end ? unproved(tx, end) : []);
      });
      return words.filter((word) => takes(item, word)).map((word) => ({ ...word, item }));
    }),
  }));
  const { owed, waits } = rest;
  let blocked = waits[0] && (wrong.get(waits[0].item.number) ?? "unverified " + waits[0].source);
  let review: Saved["actions"][number] | undefined;
  // A review goes out once every result saved before the room asked for it is handled. One that cannot be read yet keeps it only when
  // it would go to the same step.
  for (const [i, { action }] of state.reviews.entries()) {
    const asked = yield* rest.asked[i]!;
    const waiting = Option.match(asked, {
      onNone: () => true,
      onSome: (position) =>
        waits.some(
          (word) =>
            word.position < position &&
            targetsOf(word.item.edge).some((end) => "id" in end && end.id === action.to.id),
        ),
    });
    if (waiting) blocked ??= "request " + action.to.id;
    else if (Option.exists(asked, (position) => !next || next.position >= position)) {
      review = action;
      break;
    }
  }
  const event = review ? undefined : next;
  const waitsFor = owed.find(({ ready }) => !ready);
  blocked ??= waitsFor && "owed " + waitsFor.action.to.id;
  const due = [
    ...(review ? [{ id: local("review", turn), action: review }] : []),
    ...owed.flatMap(({ ready, action }) => (ready ? [{ id: ready, action }] : [])),
  ];
  // Who a send is for may have lost access since. Its refusal still has to be saved, and anybody of the room can ask for that. With nobody
  // left it waits, and nothing asks, until somebody may use the room again.
  const chosen = event
    ? {
        id: local(`news-${event.source}-${event.revision}-${event.index}`, turn),
        behind: ready.find((item) => takes(item, wordOf(event)))!.contributors,
      }
    : yield* room.ledger.transaction((tx) => {
        const may = (sender: Sender) =>
          standing(tx, room, flow, [sender], Number.MAX_SAFE_INTEGER) === "allowed";
        const anyone = live.find(({ settled }) => settled)?.contributors;
        for (const { id, action } of due) {
          const [first, ...rest] = sendersOf(action).filter(may);
          if (first) return { id, behind: [first, ...rest] as const };
        }
        return due[0] && anyone && { id: due[0].id, behind: anyone };
      });
  return {
    ...chosen,
    ...(blocked && { blocked }),
    streams,
    state,
    live,
    ends,
    ...(event && { event }),
    taken: event
      ? ready.flatMap((item) =>
          takes(item, wordOf(event)) ? [{ ...item, routes: lines.get(item.number)! }] : [],
        )
      : [],
    ...(review && { review }),
  };
});

const Decided = Schema.NullOr(Schema.Struct({ state: Saved, sends: Schema.Array(ScriptAction) }));
const together = (senders: readonly Sender[], more: Array.NonEmptyReadonlyArray<Sender>) => {
  const rest = more.filter((sender) => !senders.some((one) => Equal.equals(one, sender)));
  return { identity: { _tag: "stamped", senders: [...senders, ...rest] } };
};
/** Take at most one event. Everything it starts is on the journal before anything is sent, so a turn run again sends the same. */
const decide = (room: Room, flow: To, delivery: Program.DeliveryId) =>
  Tool.make("room-look", {
    parameters: Schema.Struct({}),
    success: Decided,
    execute: Effect.fnUntraced(function* () {
      const {
        state: found,
        live,
        ends: all,
        event,
        taken,
        review,
      } = yield* oldest(room, flow, delivery).pipe(Effect.orDie);
      const state: Saved = { ...found, actions: [] };
      if (review) {
        const reviews = state.reviews.filter(({ action }) => action.local !== review.local);
        return { state: { ...state, reviews }, sends: [review] };
      }
      if (!event) return null;
      const contributors = new Map<number, Live["contributors"]>(
        taken.map((item) => [item.number, item.contributors]),
      );
      const ids = [...new Set(taken.flatMap(({ edge }) => endsOf(edge).map(({ id }) => id)))];
      const ends = new Map(ids.map((id) => [id, all.get(id)!]));
      const routes = taken.flatMap(({ edge, number, routes }) => {
        const own = [...new Set(endsOf(edge).map(({ id }) => id))];
        const at = (slot: number) => ids.indexOf(own[slot]!);
        return routes.map((route) => ({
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
      const senders = Option.getOrUndefined(stamp(event.metadata.identity))?.senders;
      const over = ProcessLedger.Event.guards.ended(event.event);
      const steps = [...ends.values()].map(({ to }) => to);
      const { next } = yield* pick(
        flow.id,
        { ...state, counts, children: steps },
        {
          routes,
          slots: [...ends.values()].map(({ found, to }) => ({
            declaration: found!.declaration,
            start: { program: { text: aliasOf(to.name) } },
          })),
          questions: [],
        },
        event,
        ids.indexOf(event.source),
        steps,
        ({ line }) => together((!over && senders) || [], contributors.get(line)!),
        ({ line }) => line,
      );
      const { reviews, actions, ...chosen } = next();
      const { source, revision, index, position } = event;
      // Without a stamp nobody can answer for the event, so nothing it starts may go out.
      const from = over || senders ? { since: position } : {};
      const waiting = state.reviews.length;
      return {
        state: {
          ...chosen,
          actions: [],
          reviews: reviews.map((one, i) =>
            i < waiting ? one : { ...one, action: { ...one.action, ...from } },
          ),
          progress: [
            ...state.progress.filter(
              ({ line }) => !contributors.has(line!) && live.some(({ number }) => number === line),
            ),
            ...taken.map(({ number: line }) => ({ line, source, revision, index, position })),
          ],
        },
        sends: actions.map((action) => ({ ...action, ...from })),
      };
    }),
  });

/** What the host does for a script, and the one send a room needs beside it. */
export interface Rooming extends Context.Service.Shape<typeof ScriptHost> {
  /**
   * Send one action, without waiting for a recipient that is not there: false, and the same action can be offered again. `refused` is
   * asked in the transaction that admits it. When it says so, the refusal is saved in place of the send.
   */
  readonly offer: (
    issuer: Id,
    action: typeof ScriptAction.Type,
    refused: (tx: Transaction) => boolean,
  ) => Effect.Effect<boolean>;
  /** Look at a room's flow from outside while this host is open, and ask it for a look of its own only when there is work. */
  readonly attend: (
    flow: To,
    look: Effect.Effect<Pick<Found, "id" | "blocked" | "streams" | "behind">, Failure | Refusal>,
  ) => Effect.Effect<void, never, Scope.Scope>;
}
/**
 * One look: offer again what the room owes, then take the oldest event. A look that finds nothing decides nothing. A question is named after
 * the room's saved state, so one that changed nothing is set aside: else the same work could never be asked about again.
 */
export const look = Effect.fnUntraced(function* (room: Room, { offer, setAside }: Rooming) {
  const delivery = yield* ProcessLedger.currentDelivery;
  const id = yield* ProcessLedger.Recipient;
  if (!delivery || !id) return yield* Effect.die("missing room flow");
  const { name } = delivery;
  const flow = yield* room.ledger
    .transaction((tx) => {
      const { original } = registration(tx, { name, id });
      const { place: computer, room: at } = original!;
      return { name, id, computer, room: at! };
    })
    .pipe(Effect.orDie);
  const prior = yield* Current;
  const decision = yield* Effect.result(decide(room, flow, delivery.id)({}));
  // Whoever asks may lose use during this turn. It is set aside then, so the host can ask again in another name.
  if (Result.isFailure(decision))
    return lostAccess(decision.failure)
      ? yield* setAside({ name, id }, delivery.id)
      : yield* Effect.die(decision.failure);
  const decided = decision.success;
  const owed = [];
  for (const action of [...(prior?.actions ?? []), ...(decided?.sends ?? [])]) {
    const { since, metadata } = action;
    const senders = Option.getOrUndefined(stamp(metadata.identity))?.senders;
    // Whoever caused the event or typed the line has to have kept use since then, however long the send waited. A new grant changes nothing.
    const refused = (tx: Transaction) =>
      !senders || since === undefined || standing(tx, room, flow, senders, since) !== "allowed";
    if (!(yield* offer(id, action, refused))) owed.push(action);
  }
  const state = decided?.state ?? prior;
  if (state && (decided || owed.length !== state.actions.length))
    return yield* Current.set({ ...state, actions: owed });
  // What the host saw is gone again, as when a source was cut off since, or an earlier look took it. The host asks anew once it sees work.
  yield* setAside({ name, id }, delivery.id);
});
