import type { Line } from "@kalfa/fabsh";
import { STREAM as members } from "@kalfa/identity/ledger";
import {
  type Entry,
  EntryId,
  type Ledger,
  type Prefix,
  type Revision,
  type Transaction,
} from "@kalfa/ledger";
import { STREAM as grants } from "@kalfa/permissions/ledger";
import type { Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import {
  connectionsOf,
  endOf,
  endsOf,
  liveOf,
  recordOf,
  Removed,
  type Room,
} from "./Connections.ts";
import { author, type LineOf, partsOf, render } from "./ConnectionWords.ts";
import { breakOf } from "./Continuity.ts";
import { kept } from "./Kept.ts";
import { Input } from "./programs/Flow.ts";
import { keyOf } from "./Send.ts";
import { rows, stream as tree } from "./TreeLedger.ts";

type To = typeof ProcessLedger.Addressed.fields.to.Type;
export type Typed = NonNullable<Extract<Line, { _tag: "disconnect" }>["edge"]>;
type Target = Typed["to"];
type Named = { readonly actor: string };
/** What a typed `disconnect` comes to at the prompt, before anything is sent. */
type Choice =
  | { readonly connection: Revision }
  /** An answer that is no refusal. Each of its lines is a row. */
  | { readonly said: string }
  | { readonly fault: string; readonly text: string };

const none = "Nothing is connected in this room.";
const opening = "Connected here. Type a line to remove its connection:";
const command = (line: string) => "disconnect " + line;
const no = (fault: string, why: string): Choice => ({ fault, text: "not disconnected · " + why });

/** The words of a line. They name no process, so a line still means its connection when a step is gone or its name was given to another. */
const wordsOf = (line: LineOf<Named>) => partsOf(line, ({ actor }) => actor, true);
type Words = ReturnType<typeof wordsOf>;
const wordsTyped = ({ from, to, cap }: Typed) => {
  const source = ({ actor, event }: Typed["from"]) => ({ actor: actor.text, event: event.text });
  const target = (end: Target): LineOf<Named>["to"] => {
    const map =
      "map" in end && end.map
        ? { map: end.map.map(({ field, value }) => ({ field: field.text, value: value.text })) }
        : {};
    if (end._tag === "send") return { actor: end.actor.text, input: end.input.text, ...map };
    // No room keeps one of these, so its words only have to read as they were typed.
    return end._tag === "question"
      ? { event: `? -> @${end.actor.text}.${end.input.text}`, ...map }
      : { event: end.event.text + (end._tag === "ending" ? "!" : ""), ...map };
  };
  return wordsOf({
    from: source(from),
    to: target(to),
    ...(cap
      ? {
          cap: {
            count: cap.count.text,
            ...(cap.refill ? { refill: source(cap.refill) } : {}),
            otherwise: target(cap.otherwise),
          },
        }
      : {}),
  });
};
const parts = ["map", "limit", "fallback"] as const;
const absent = { map: "no field map", limit: "no limit", fallback: "no limit" };
/** The first part in which two lines with the same ends differ. */
const difference = (live: Words, yours: Words) => parts.find((part) => live[part] !== yours[part]);

/** What a flow's inbox holds after one row, or all of it. A flow that had the name before took its own. */
const mailOf = (tx: Transaction, flow: To, after?: Entry) =>
  Result.getOrThrow(rows(tx, InboxLedger.streamOf(flow.name), undefined, after)).flatMap(
    ({ type, body, revision }) => {
      if (type !== "addressed") return [];
      const mail = Schema.decodeUnknownSync(ProcessLedger.Addressed)(body);
      return mail.to.id === flow.id ? [{ ...mail, revision }] : [];
    },
  );
const Turned = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Union([
        Schema.Struct({ _tag: Schema.Literals(["input", "ignored"]), inbox: Schema.Int }),
        Schema.Struct({ _tag: Schema.Literal("step_ok") }),
      ]),
    }),
  }),
);
/**
 * What the flow has not done yet, by its own journal: a message it set aside is done, whether or not a refusal was saved, and one it took is
 * done with its turn. It takes one at a time, in order.
 */
function waitingIn(tx: Transaction, flow: To) {
  let taken = 0;
  let done = 0;
  for (const { body } of Result.getOrThrow(rows(tx, `journal/${flow.name}#${flow.id}`))) {
    const msg = Option.getOrUndefined(Turned(body))?.record.msg;
    if (msg && "inbox" in msg) taken = msg.inbox;
    if (msg && msg._tag !== "input") done = taken;
  }
  return mailOf(tx, flow).filter(({ revision }) => revision > done);
}
const edgeOf = Schema.decodeUnknownOption(Input.cases.edge);
const removalOf = Schema.decodeUnknownOption(Input.cases.disconnect);
/** The connections that a `disconnect` among these names. */
const named = (mail: ReturnType<typeof mailOf>) =>
  new Set(
    mail.flatMap(({ message }) =>
      Option.match(removalOf(message), { onNone: () => [], onSome: (one) => [one.connection] }),
    ),
  );

/**
 * The connections that a `disconnect` behind this delivery names. A removal counts from the moment the project saved the line, so a look that
 * stands before it in the queue chooses nothing more for them.
 */
export const leaving = (tx: Transaction, flow: To, delivery: Program.DeliveryId) => {
  const inbox = InboxLedger.streamOf(flow.name);
  return named(mailOf(tx, flow, Option.getOrThrow(tx.get(inbox, EntryId.make(delivery)))));
};

/** Find what a typed line would remove, or list what it could. A connection is found by the words of its saved line. */
export function choose(tx: Transaction, room: Room, flow: To | undefined, typed?: Typed): Choice {
  // A removal that waits counts already. Else a line typed again behind it would be taken for the one that is going.
  const waiting = flow ? waitingIn(tx, flow) : [];
  const going = named(waiting);
  const live = flow ? liveOf(tx, room, flow).filter(({ number }) => !going.has(number)) : [];
  if (!typed) {
    // A step that is gone says nothing more, so what listened to it is over too.
    const lines = live.flatMap(({ edge }) =>
      endOf(tx, room, flow!, edge.from)?.gone === false ? [command(render(edge))] : [],
    );
    return { said: lines.length ? [opening, ...lines].join("\n") : none };
  }
  const yours = wordsTyped(typed);
  const joins = (words: Words) => words.ends === yours.ends;
  const same = (words: Words) => joins(words) && !difference(words, yours);
  const newest = live.toReversed().map((item) => ({ ...item, words: wordsOf(item.edge) }));
  const found = newest.find(({ words }) => same(words));
  if (found) return { connection: found.number };
  const near = newest.find(({ words }) => joins(words));
  if (near) {
    const part = difference(near.words, yours)!;
    const has = near.words[part] || absent[part];
    const show = command(render(near.edge));
    return no(
      "differs",
      `the live one has ${has}, and yours has ${yours[part] || absent[part]}. To remove it: ${show}`,
    );
  }
  if (flow) {
    // A line that waits is newer than every answer, so it goes before a connection that is over.
    const waits = waiting.some(({ message }) =>
      Option.exists(edgeOf(message), (edge) => joins(wordsOf(edge))),
    );
    if (waits)
      return no("waiting", "the room has not answered that line yet. Type this again in a moment.");
    const { decided, removed } = recordOf(tx, flow.id);
    const over = [...decided].flatMap(([number, { result }]) =>
      result._tag === "connected" && same(wordsOf(result.edge)) ? [number] : [],
    );
    // One that ended and was never removed comes first. Of removed ones the newest is the one people talk about.
    const last = over.findLast((number) => !removed.has(number)) ?? over.at(-1);
    if (last !== undefined) return { connection: last };
  }
  return no("NoConnection", "no such connection here. To see them all, type disconnect");
}

/** Save one removal, once. A number that names no connection saves nothing: a turn that failed on it would hold the whole room. */
export const disconnect = Effect.fnUntraced(function* (
  writer: Ledger["Service"],
  row: typeof Removed.Type,
) {
  const stream = connectionsOf(row.to.id);
  const key = keyOf(row.send);
  yield* writer.transaction((tx) => {
    if (Option.isSome(tx.get(stream, key))) return;
    const { decided } = recordOf(tx, row.to.id);
    if (decided.get(row.connection)?.result._tag !== "connected") return;
    Result.getOrThrow(tx.append(stream, key, { type: "removed", body: Removed.make(row) }));
  });
}, Effect.orDie);

/** What the sender of a `disconnect` alone reads: who was first, when it was somebody else's line. The room says the first one to everybody. */
export function toldOff(tx: Transaction, flow: To, key: EntryId, connection: Revision) {
  const { decided, removed } = recordOf(tx, flow.id);
  const result = decided.get(connection)?.result;
  if (result?._tag !== "connected") return "quiet";
  const own = Option.getOrUndefined(tx.get(connectionsOf(flow.id), key));
  const first = removed.get(connection);
  if (!own || !first) return "waiting";
  if (first.row.id === key) return "quiet";
  const text = `${author(first.contributors)} already disconnected ${render(result.edge)}`;
  return { at: own.arrivedAt, text };
}

/** When each connection of a flow ended. An ending never moves, so it is worked out once. */
const endings = kept(() => new Map<number, Entry>());

/**
 * What the room says of its connections after one place: each line that connected, its first removal, and its end when somebody behind it lost
 * the room. All of it is worked out from saved rows. While none of them grew, only their ends are read.
 */
export function roomLines(
  tx: Transaction,
  { project }: Pick<Room, "project">,
  flow: To,
  after: number,
  prefix?: Prefix,
) {
  const access = [members, grants, tree];
  const heads = [connectionsOf(flow.id), ...access].map((stream) => tx.head(stream));
  if (!heads[0]!.revision) return;
  const through = Math.max(...heads.map(({ position }) => position));
  if (through <= after) return { through, lines: [] };
  const { decided, removed } = recordOf(tx, flow.id);
  const key = JSON.stringify([project, flow.id]);
  const ended = endings(tx, prefix, key, access, (found, next) => {
    for (const stream of access) next(stream);
    for (const [number, { result, contributors: senders, since }] of decided) {
      const off = removed.get(number)?.row.position ?? Infinity;
      if (result._tag !== "connected" || found.has(number) || off <= after) continue;
      const broke = breakOf(tx, { senders, project, room: flow.room }, since, flow);
      if (broke) found.set(number, broke);
    }
  });
  const lines = [...decided].flatMap(([number, { result, contributors, row }]) => {
    if (result._tag !== "connected") return [];
    const { edge } = result;
    const line = render(edge);
    const off = removed.get(number);
    const say = (kind: string, { position, arrivedAt }: Entry, by: typeof contributors) => ({
      occurrence: `${kind}:${number}`,
      position,
      at: arrivedAt,
      starter: readersOf([by[0]])[0],
      ends: endsOf(edge),
      /** The sender typed these names to do this. They read it, whatever else they may see. */
      own: kind === "disconnected",
      ...(kind === "ended"
        ? { name: "room", text: line + " has ended. To go on, type it again." }
        : { name: author(by), text: `${kind} ${line}` }),
    });
    const broke = ended.get(number);
    return [
      say("connected", row, contributors),
      ...(off ? [say("disconnected", off.row, off.contributors)] : []),
      ...(broke && !(off && off.row.position < broke.position)
        ? [say("ended", broke, contributors)]
        : []),
    ];
  });
  return { through, lines: lines.filter(({ position }) => position > after) };
}
export type RoomLines = NonNullable<ReturnType<typeof roomLines>>;
