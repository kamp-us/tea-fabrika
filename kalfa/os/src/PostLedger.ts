import {
  type Entry,
  EntryId,
  type Ledger,
  type Prefix,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { Effect, Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { kept } from "./Kept.ts";
import { membership } from "./Membership.ts";
import type { Content } from "./PostContent.ts";
import { fingerprint, Owner, PostAttempt, PostDecision, type PostRow } from "./RoutingLedger.ts";
import { failure, keyOf, type SendFailed, stamp } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

export const unavailable = (cause?: unknown) => failure("unavailable", cause);
export const transaction = <A>(
  ledger: Ledger["Service"],
  step: (tx: Transaction, prefix?: Prefix) => Result.Result<A, SendFailed>,
) =>
  ledger.transaction(step).pipe(
    Effect.mapError(unavailable),
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
    Effect.flatMap(Effect.fromResult),
  );

type Stream = "post-prepared" | "post-decisions" | "post-attempts" | "post-answers";
const Saved = Schema.Struct({
  request: PostAttempt,
  decision: Schema.optionalKey(PostDecision),
  fingerprint: Schema.String,
});
const decode = Schema.decodeUnknownSync(Saved, strict);
const readRemoval = Schema.decodeUnknownSync(Schema.Struct({ send: PostAttempt.fields.send }));
const stamped = (entry: Entry, senders: PostAttempt["senders"]) =>
  Equal.equals(entry.metadata.writer, { _tag: "runner" }) &&
  Equal.equals(entry.metadata.identity, { _tag: "stamped", senders });

export const issuerOf = (origin: Owner) =>
  Owner.match(origin, { personal: (o) => o.issuer, project: (o) => o.root });
export const valid = (r: PostAttempt) => {
  const { origin, project, send, senders, room, read } = r;
  return (
    r.owner === origin.root &&
    project === origin.project &&
    send.issuer === issuerOf(origin) &&
    (!Owner.guards.personal(origin) || Equal.equals(senders.at(-1), origin.sender)) &&
    read.project === project &&
    read.room === room &&
    Equal.equals(read.readers, readersOf(senders)) &&
    r.mentions.every((m) => m.send.issuer === send.issuer) &&
    new Set([send, ...r.mentions.map((m) => m.send)].map(keyOf)).size === r.mentions.length + 1
  );
};

export function save(
  tx: Transaction,
  stream: Stream,
  request: PostAttempt,
  decision?: PostDecision,
) {
  const item = decision ? { request, decision } : { request };
  Result.getOrThrow(
    tx.append("os/" + stream, keyOf(request.send), {
      type: stream,
      body: { ...item, fingerprint: fingerprint(item) },
    }),
  );
}

interface Item {
  readonly request: PostAttempt;
  readonly decision?: PostDecision;
  readonly position: number;
}
const history = kept(() => ({
  items: new Map<string, Item>(),
  open: new Map<string, Item>(),
  unposted: new Map<string, Map<string, Item>>(),
  posted: new Map<string, number>(),
}));
export interface Records {
  readonly items: ReadonlyMap<string, Item>;
  /** Every attempt that has no decision yet. */
  readonly open: ReadonlyMap<string, Item>;
  /** By room, every attempt that put no post there: open, refused or not posted. */
  readonly unposted: ReadonlyMap<string, ReadonlyMap<string, Item>>;
  /** By stream, how many posts the decisions put there. */
  readonly posted: ReadonlyMap<string, number>;
}

/** Every post attempt of the project and its decision, each row checked once. The caller reads the answer inside its own step, since later rows join it. */
export function records(
  tx: Transaction,
  prefix: Prefix | undefined,
  scope: Owner,
  personal = false,
): Records {
  const prepared: Stream = personal ? "post-attempts" : "post-prepared";
  const decided: Stream = personal ? "post-answers" : "post-decisions";
  const streams = ["os/" + prepared, "os/" + decided];
  const key = JSON.stringify([scope.project, scope.root, personal]);
  return history(tx, prefix, key, streams, ({ items, open, unposted, posted }, next) => {
    for (const stream of [prepared, decided]) {
      const final = stream === decided;
      for (const entry of next("os/" + stream)) {
        const { fingerprint: hash, ...item } = decode(entry.body);
        const { request, decision } = item;
        const key = keyOf(request.send);
        const prior = items.get(key);
        if (
          !stamped(entry, request.senders) ||
          entry.type !== stream ||
          entry.id !== key ||
          fingerprint(item) !== hash ||
          !valid(request) ||
          (!personal && request.mentions.some((m) => m.target._tag === "private")) ||
          request.project !== scope.project ||
          request.owner !== scope.root ||
          !!decision !== final ||
          (final
            ? !prior ||
              prior.decision ||
              prior.position >= entry.position ||
              !Equal.equals(request, prior.request)
            : prior) ||
          (decision?._tag === "posted" &&
            (decision.entry !== key ||
              decision.stream !== "os/rooms/" + request.room ||
              (!personal &&
                (decision.position >= entry.position ||
                  decision.position <= (prior?.position ?? 0)))))
        )
          throw new Error("invalid post history");
        const saved = { ...item, position: entry.position };
        items.set(key, saved);
        if (final) open.delete(key);
        else open.set(key, saved);
        const room = unposted.get(request.room) ?? new Map<string, Item>();
        unposted.set(request.room, room);
        if (decision?._tag === "posted") {
          room.delete(key);
          posted.set(decision.stream, (posted.get(decision.stream) ?? 0) + 1);
        } else room.set(key, saved);
      }
    }
  });
}
export const bodyOf = ({ project, owner, room, send, senders, content, sentAt }: PostAttempt) => ({
  project,
  owner,
  room,
  send,
  senders,
  content,
  sentAt,
});
export const removalId = (request: Pick<PostAttempt, "send">) =>
  EntryId.make("removed-" + fingerprint(request.send));

/** The rooms that these entries of `os/post-decisions` put a post in, each once with its posts. */
export const postedIn = (entries: readonly Entry[]) => {
  const rooms = new Map<string, EntryId[]>();
  for (const { id, body } of entries) {
    const { request, decision } = decode(body);
    if (decision?._tag !== "posted") continue;
    rooms.set(request.room, [...(rooms.get(request.room) ?? []), id]);
  }
  return rooms;
};

type Posted = Extract<PostRow, { _tag: "posted" }>;
const rooms = kept(() => ({
  visible: new Map<string, Posted>(),
  occurrences: new Map<number, string>(),
  mentioned: new Set<string>(),
  posts: 0,
  lastRemoval: Revision.make(0),
  /** The posts whose words changed since `content` was last checked. */
  unchecked: new Set<string>(),
  content: undefined as Content | undefined,
}));

const posts = (entry: Entry, request: PostAttempt) =>
  entry.type === "posted" &&
  entry.id === keyOf(request.send) &&
  stamped(entry, request.senders) &&
  Equal.equals(entry.body, bodyOf(request));
const removes = (entry: Entry, { send }: PostAttempt) =>
  entry.type === "removed" &&
  entry.id === removalId({ send }) &&
  Equal.equals(entry.metadata.writer, { _tag: "runner" }) &&
  Option.exists(stamp(entry.metadata.identity), ({ senders }) =>
    Equal.equals(entry.body, { send, senders }),
  );

/** Validate both directions of the receipt link before disclosing any row. */
export function projectRoom(
  tx: Transaction,
  prefix: Prefix | undefined,
  stream: string,
  { items, posted }: Records,
  content: Content,
  scope: Owner,
) {
  const members = membership(tx, prefix, scope, stream);
  const key = JSON.stringify([scope.project, scope.root, stream]);
  const room = rooms(tx, prefix, key, [stream], (room, next) => {
    for (const entry of next(stream)) {
      if (entry.type === "joined" || entry.type === "left") continue;
      if (entry.type === "removed") {
        const { send } = readRemoval(entry.body);
        const key = keyOf(send);
        const prior = room.visible.get(key);
        const request = items.get(key)?.request;
        if (!request || !removes(entry, request)) throw new Error("bad removal");
        if (!prior || prior.removed !== undefined) throw new Error("orphan removal");
        room.lastRemoval = entry.revision;
        room.occurrences.set(entry.revision, key);
        room.visible.set(key, { ...prior, removed: entry.position });
        room.unchecked.add(key);
        continue;
      }
      const item = items.get(entry.id);
      if (!item || !posts(entry, item.request)) throw new Error("bad room post");
      const { request, decision } = item;
      if (
        decision?._tag !== "posted" ||
        decision.stream !== stream ||
        decision.position !== entry.position ||
        decision.revision !== entry.revision
      )
        throw new Error("bad post receipt");
      const { send, senders, sentAt } = request;
      room.occurrences.set(entry.revision, entry.id);
      room.visible.set(entry.id, {
        ...decision,
        room: request.room,
        send,
        author: senders[0],
        sentAt,
      });
      room.unchecked.add(entry.id);
      if (request.mentions.length) room.mentioned.add(entry.id);
      room.posts++;
    }
  });
  // Each post in the room had its own decision above, so an equal count leaves no decision without its post.
  if (room.posts !== (posted.get(stream) ?? 0)) throw new Error("missing post");
  /** Is this row of the room still the one that was kept? Whoever shows a row asks this of it first. */
  const still = (entry: Entry) => {
    const key = room.occurrences.get(entry.revision);
    if (key === undefined) return entry.type === "joined" || entry.type === "left";
    const row = room.visible.get(key)!;
    const { request } = items.get(key)!;
    return entry.position === row.position
      ? entry.revision === row.revision && posts(entry, request)
      : entry.position === row.removed && removes(entry, request);
  };
  /** The post with its words, read now. */
  const shown = (key: string): Posted | undefined => {
    const row = room.visible.get(key);
    if (!row) return;
    const words = content.get(items.get(key)!.request.content);
    if (row.removed !== undefined) {
      if (words !== undefined) throw new Error("removed content");
      return row;
    }
    if (words === undefined || fingerprint([row.send, words]) !== items.get(key)!.request.content)
      throw new Error("missing content");
    return { ...row, words };
  };
  /** Checks the words of every post that this host has not checked since they changed. */
  const checkWords = () => {
    if (room.content !== content) for (const key of room.visible.keys()) room.unchecked.add(key);
    room.content = content;
    for (const key of room.unchecked) {
      shown(key);
      room.unchecked.delete(key);
    }
  };
  const { visible, occurrences, mentioned, lastRemoval } = room;
  return {
    members,
    visible: visible as ReadonlyMap<string, Posted>,
    occurrences: occurrences as ReadonlyMap<number, string>,
    mentioned: mentioned as ReadonlySet<string>,
    lastRemoval,
    still,
    shown,
    checkWords,
    /** The whole room with its words, each row read again. */
    all: () => {
      if (!Result.getOrThrow(rows(tx, stream)).every(still)) throw new Error("changed room");
      return new Map<string, PostRow>([...visible.keys()].map((key) => [key, shown(key)!]));
    },
  };
}
