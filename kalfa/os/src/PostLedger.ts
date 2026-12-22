import { EntryId, Revision, type Entry, type Ledger, type Transaction } from "@kalfa/ledger";
import { Effect, Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { membership } from "./Membership.ts";
import type { Content } from "./PostContent.ts";
import { fingerprint, Owner, PostAttempt, PostDecision, type PostRow } from "./RoutingLedger.ts";
import { failure, keyOf, type SendFailed, stamp } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

export const unavailable = (cause?: unknown) => failure("unavailable", cause);
export const transaction = <A>(
  ledger: Ledger["Service"],
  step: (tx: Transaction) => Result.Result<A, SendFailed>,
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

export function records(tx: Transaction, scope: Owner, personal = false) {
  const entries = new Map<
    string,
    { request: PostAttempt; decision?: PostDecision; position: number }
  >();
  const load = (stream: Stream, final: boolean) => {
    for (const entry of Result.getOrThrow(rows(tx, "os/" + stream))) {
      const { fingerprint: hash, ...item } = decode(entry.body);
      const { request, decision } = item;
      const key = keyOf(request.send);
      const prior = entries.get(key);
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
      entries.set(key, { ...item, position: entry.position });
    }
  };
  load(personal ? "post-attempts" : "post-prepared", false);
  load(personal ? "post-answers" : "post-decisions", true);
  return entries;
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
export const removalId = (request: PostAttempt) =>
  EntryId.make("removed-" + fingerprint(request.send));

/** The room of each posted entry of `os/post-decisions`, once. */
export const postedIn = (entries: readonly Entry[]) =>
  new Set(
    entries.flatMap(({ body }) => {
      const { request, decision } = decode(body);
      return decision?._tag === "posted" ? [request.room] : [];
    }),
  );

/** Validate both directions of the receipt link before disclosing any row. */
export function projectRoom(
  tx: Transaction,
  stream: string,
  items: ReturnType<typeof records>,
  content: Content,
  scope: Owner,
  wanted?: ReadonlySet<string>,
) {
  const entries = Result.getOrThrow(rows(tx, stream));
  const members = membership(tx, scope, stream, entries);
  const occurrences = new Map<number, string>();
  const visible = new Map<string, PostRow>();
  const expected = new Map<string, PostAttempt>();
  for (const [key, { request, decision }] of items) {
    if (decision?._tag === "posted" && decision.stream === stream) expected.set(key, request);
  }
  const removals = new Map<string, PostAttempt>();
  let lastRemoval = Revision.make(0);
  for (const entry of entries) {
    if (entry.type === "joined" || entry.type === "left") continue;
    if (entry.type === "removed") {
      const request = removals.get(entry.id);
      const senders = Option.getOrThrow(stamp(entry.metadata.identity)).senders;
      if (
        !request ||
        !Equal.equals(entry.body, { send: request.send, senders }) ||
        !Equal.equals(entry.metadata.writer, { _tag: "runner" })
      )
        throw new Error("bad removal");
      const key = keyOf(request.send);
      const prior = visible.get(key);
      if (!prior || prior.removed !== undefined) throw new Error("orphan removal");
      lastRemoval = entry.revision;
      occurrences.set(entry.revision, key);
      visible.set(key, { ...prior, removed: entry.position });
      continue;
    }
    const request = expected.get(entry.id);
    if (
      !request ||
      entry.type !== "posted" ||
      !stamped(entry, request.senders) ||
      !Equal.equals(entry.body, bodyOf(request))
    )
      throw new Error("bad room post");
    const decision = items.get(entry.id)?.decision;
    if (
      decision?._tag !== "posted" ||
      decision.position !== entry.position ||
      decision.revision !== entry.revision
    )
      throw new Error("bad post receipt");
    const { room, send, senders, sentAt } = request;
    occurrences.set(entry.revision, entry.id);
    visible.set(entry.id, { ...decision, room, send, author: senders[0], sentAt });
    removals.set(removalId(request), request);
    expected.delete(entry.id);
  }
  if (expected.size) throw new Error("missing post");
  for (const [key, row] of visible) {
    const request = items.get(key)!.request;
    if (wanted && !wanted.has(key)) continue;
    const words = content.get(request.content);
    if (row.removed !== undefined) {
      if (words !== undefined) throw new Error("removed content");
    } else {
      if (words === undefined || fingerprint([row.send, words]) !== request.content)
        throw new Error("missing content");
      visible.set(key, { ...row, words });
    }
  }
  return { visible, members, entries, occurrences, lastRemoval };
}
