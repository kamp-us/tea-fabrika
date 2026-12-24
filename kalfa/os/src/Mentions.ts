import type { ProjectId } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import type { RoomDoor } from "@kalfa/kernel";
import { type Entry, Ledger, type Prefix, Revision, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { type Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { continuity, membership, resources } from "./Continuity.ts";
import { scopeOf } from "./MentionAccess.ts";
import type { MentionStates } from "./MentionTurns.ts";
import type { Content } from "./PostContent.ts";
import { projectRoom, records, transaction, unavailable } from "./PostLedger.ts";
import type { Rooms } from "./RoomFlow.ts";
import {
  fingerprint,
  type Mention,
  type MentionResult,
  type PostAttempt,
  type PostRow,
} from "./RoutingLedger.ts";
import { current, Decision, evidence, keyOf, placeMail, stamp } from "./Send.ts";
import { rows, stream as tree } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

type Send = PostAttempt["send"];
const links = "os/post-mentions";
const decisions = "os/post-decisions";
const sends = "os/sends";
const waiting = { _tag: "waiting" } as const;
const recheck = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck;
/** Is the row an id gives also the row at its revision, between the rows beside it? A walk of the whole stream would ask no more of this one row. */
function inPlace(tx: Transaction, stream: string, entry: Entry) {
  const at = (revision: number) =>
    tx.read(stream, Revision.make(revision - 1), { limit: 1 }).entries[0];
  const { revision, position } = entry;
  const head = tx.head(stream);
  const before = revision > 1 ? at(revision - 1) : { position: 0 };
  const after = revision < head.revision ? at(revision + 1) : { position: head.position + 1 };
  return (
    Equal.equals(at(revision), entry) &&
    !!before &&
    before.position < position &&
    !!after &&
    position < after.position &&
    (revision < head.revision || (revision === head.revision && position === head.position))
  );
}
function proof(tx: Transaction, stream: string, send: Send, request: PostAttempt, after: number) {
  const key = keyOf(send);
  const entry = Option.getOrUndefined(tx.get(stream, key));
  if (entry && !inPlace(tx, stream, entry)) throw new Error("detached mention proof");
  if (
    entry &&
    (entry.stream !== stream ||
      entry.id !== key ||
      entry.position <= after ||
      !Equal.equals(entry.metadata.writer, { _tag: "runner" }) ||
      !(stream === links && entry.type === "refused"
        ? Option.isSome(stamp(entry.metadata.identity))
        : Equal.equals(entry.metadata.identity, { _tag: "stamped", senders: request.senders })))
  )
    throw new Error("invalid mention proof");
  return entry;
}
function delivery(
  request: PostAttempt,
  m: Mention,
  to: typeof ProcessLedger.Addressed.fields.to.Type,
) {
  const { project, room, send: post, content } = request;
  const message = { _tag: "mention", data: { project, room, post, content } };
  const senders = readersOf(request.senders);
  const claim = {
    project,
    home: request.read.computer,
    to,
    send: m.send,
    senders,
    requester: senders[0],
    post: fingerprint([request, m]),
  };
  return { message, claim: { ...claim, fingerprint: fingerprint({ ...claim, message }) } };
}
type Posted = Extract<PostRow, { _tag: "posted" }>;
function resultOf(
  tx: Transaction,
  request: PostAttempt,
  m: Mention,
  after: number,
  post: Posted,
): MentionResult {
  const { target, send } = m;
  const link = proof(tx, links, send, request, after);
  const row = proof(tx, sends, send, request, after);
  const operation = fingerprint([request, m]);
  const intent = proof(tx, "os/post-intents", send, request, 0);
  if (request.reserved || intent) {
    if (
      !intent ||
      intent.type !== "mention" ||
      intent.position >= after ||
      !Equal.equals(intent.body, { operation })
    )
      throw new Error("changed mention intent");
  }
  const inbox =
    target._tag === "found"
      ? Result.getOrThrow(rows(tx, InboxLedger.streamOf(target.to.name))).filter(
          (e) =>
            e.type === "addressed" &&
            Equal.equals(Schema.decodeUnknownSync(ProcessLedger.Addressed)(e.body).send, send),
        )
      : [];
  if (inbox.length && (!link || !row)) throw new Error("orphan mail");
  if (!link) {
    if (row || Option.isSome(tx.get("os/pending", keyOf(send)))) throw new Error("detached send");
    return waiting;
  }
  const removed = post.removed !== undefined && post.removed < link.position;
  const reason = target._tag !== "found" ? "NoProcess" : removed ? "removed" : "denied";
  if (link.type === "refused") {
    const reporter = fingerprint(link.metadata.identity!);
    if (
      row ||
      !Equal.equals(link.body, { operation, reporter, reason }) ||
      membership(tx, request, post.position, undefined, link.position) !== "denied"
    )
      throw new Error("invalid project refusal");
    return { _tag: "refused", reason };
  }
  if (link.type !== "mention") throw new Error("invalid mention");
  if (!row) {
    if (reason === "denied" || !Equal.equals(link.body, { operation, reason }))
      throw new Error("missing mention receipt");
    return { _tag: "refused", reason };
  }
  if (
    target._tag !== "found" ||
    removed ||
    link.position <= row.position ||
    !Equal.equals(link.body, { operation, receipt: fingerprint(row) })
  )
    throw new Error("mismatched mention");
  const { saved, message } = evidence(tx, row);
  const { decision, ...claim } = saved;
  const expected = delivery(request, m, target.to);
  if (!Equal.equals(expected.claim, claim)) throw new Error("changed claim");
  if (decision._tag === "refused") {
    if (inbox.length) throw new Error("mail for a refusal");
    return decision;
  }
  const mail = Option.getOrThrow(tx.get(decision.stream, decision.entry));
  if (
    !Equal.equals(inbox, [mail]) ||
    mail.position <= after ||
    !Equal.equals(expected.message, message) ||
    !Equal.equals(mail.metadata, row.metadata) ||
    !Equal.equals(mail.metadata.post, operation)
  )
    throw new Error("changed mail");
  return { ...decision, _tag: "received" };
}

function decide(
  tx: Transaction,
  request: PostAttempt,
  m: Mention,
  after: number,
  post: Posted,
  rooms: Rooms,
  reporter?: PostAttempt["senders"],
): MentionResult {
  const { position: posted, removed } = post;
  const previous = resultOf(tx, request, m, after, post);
  if (previous._tag !== "waiting") return previous;
  const { send, target } = m;
  const key = keyOf(send);
  const operation = fingerprint([request, m]);
  // Identity rejects a new append by a revoked device. A project runner can
  // record only a refusal, and only for a proved break in this exact chain.
  if (reporter) {
    if (membership(tx, request, posted) !== "denied") throw new Error("unproved refusal");
    const reason = target._tag !== "found" ? "NoProcess" : removed ? "removed" : "denied";
    const body = {
      operation,
      reason,
      reporter: fingerprint({ _tag: "stamped", senders: reporter }),
    };
    Result.getOrThrow(tx.append(links, key, { type: "refused", body }));
    return resultOf(tx, request, m, after, post);
  }
  const link = (body: Schema.Json) =>
    Result.getOrThrow(tx.append(links, key, { type: "mention", body }));
  if (target._tag !== "found" || removed) {
    const reason = target._tag === "found" ? "removed" : "NoProcess";
    link({ operation, reason });
    return resultOf(tx, request, m, after, post);
  }
  const { to } = target;
  const scope = scopeOf(tx, request.project, target, posted);
  const { message, claim } = delivery(request, m, to);
  const actor = current(tx, to);
  const save = (decision: typeof Decision.Type): MentionResult => {
    Result.getOrThrow(
      tx.append(sends, key, {
        type: "decision",
        body: { ...claim, decision },
        metadata: { post: operation },
      }),
    );
    link({ operation, receipt: fingerprint(Option.getOrThrow(tx.get(sends, key))) });
    return resultOf(tx, request, m, after, post);
  };
  if (!actor || to.computer !== request.read.computer)
    return save({ _tag: "refused", reason: "NoProcess" });
  const use = continuity(tx, request, posted, to, scope);
  if (use === "denied") return save({ _tag: "refused", reason: "denied" });
  const code = rooms.executable(actor.holder);
  if (!code) return waiting;
  const declaration = Program.binding(code).declaration;
  if (
    !declaration ||
    !Object.hasOwn(declaration.inputs, "mention") ||
    !ProcessLedger.acceptsInput([code], actor.holder.program, message)
  )
    return save({ _tag: "refused", reason: "invalid" });
  if (use === "waiting" || actor.life.fate._tag === "down") return waiting;
  return save(placeMail(tx, claim, to, message, { post: operation }));
}

/** What a writer reads for a name that nobody holds. Also what they read when they may neither read nor use the process's room. */
const unheld = ({ name, send }: Mention, { _tag }: MentionResult) => ({
  name,
  send,
  target: { _tag: "missing" as const },
  result: _tag === "waiting" ? waiting : ({ _tag: "refused", reason: "NoProcess" } as const),
});

export function projectMentions(
  tx: Transaction,
  gate: RoomDoor["Service"],
  senders: PostAttempt["senders"],
  row: Posted,
  request: PostAttempt,
  after: number,
  /** How the turn of each mention stands, for a computer that asked for it. */
  turnOf?: ReturnType<MentionStates>,
): Posted {
  const readers = readersOf(senders);
  const authors = readersOf(request.senders);
  const author =
    readers.every((r) => Equal.equals(r, authors[0])) || Equal.equals(readers, authors);
  const contributor = readers.every((r) => authors.some((a) => Equal.equals(a, r)));
  let mentioned = false;
  const mentions = [];
  for (const m of request.mentions) {
    let hidden = false;
    let agent: Parameters<ReturnType<MentionStates>>[1];
    let known = m.target._tag !== "missing";
    if (m.target._tag === "found") {
      const { to, addressee } = m.target;
      const scope = scopeOf(tx, request.project, m.target, row.position);
      known = (["read", "use"] as const).some((action) =>
        Result.isSuccess(gate.check(to.room, action)),
      );
      if (
        !row.removed &&
        (known || !author) &&
        addressee &&
        readers.every((r) => r._tag === "human" && r.id === addressee)
      )
        mentioned = true;
      if (scope?._tag === "agent") agent = to;
      hidden = resources(to, scope).some((room) => Result.isFailure(gate.check(room, "read")));
    }
    if (!contributor) continue;
    const result = resultOf(tx, request, m, after, row);
    if (!author && result._tag !== "refused") continue;
    // A delivery was told to its writer when they still had their right, so it stays told.
    if (!known && result._tag !== "received") mentions.push(unheld(m, result));
    else {
      const now = result._tag === "received" ? turnOf?.(m.send, agent) : undefined;
      // The computer that got no words for a removed post only says that nothing ran.
      const nothingRan = now === "unstarted" || now === "signedOut";
      const turn = nothingRan && row.removed !== undefined ? "removed" : now;
      const said = hidden ? { send: m.send, state: result._tag } : { ...m, result };
      mentions.push({ ...said, ...(turn ? { turn } : {}) });
    }
  }
  return {
    ...row,
    ...(mentioned ? { mentioned: true as const } : {}),
    ...(author || mentions.length ? { mentions } : {}),
  };
}

export function recovery(
  ledger: Ledger["Service"],
  computer: { project: ProjectId; place: typeof Process.Place.Type },
  root: typeof Process.Id.Type,
  content: Content,
  rooms: Rooms,
  host: PostAttempt["senders"],
  build?: Schema.Json,
) {
  const owner = { _tag: "project", project: computer.project, root } as const;
  const load = (tx: Transaction, prefix: Prefix | undefined, post: Send, send: Send) => {
    const all = records(tx, prefix, owner);
    const found = all.items.get(keyOf(post));
    const m = found?.request.mentions.find((m) => Equal.equals(m.send, send));
    if (
      !found ||
      !m ||
      found.decision?._tag !== "posted" ||
      !Equal.equals(found.request.send, post) ||
      found.request.read.computer !== computer.place
    )
      throw new Error("missing mention");
    const row = projectRoom(tx, prefix, found.decision.stream, all, content, owner).shown(
      keyOf(post),
    );
    if (!row) throw new Error("missing room post");
    return { ...found, m, row };
  };
  const recover = Effect.fnUntraced(function* (post: Send, send: Send) {
    const { source, reporter } = yield* transaction(ledger, (tx, prefix) => {
      const { request, row, m, position } = load(tx, prefix, post, send);
      const revoked =
        resultOf(tx, request, m, position, row)._tag === "waiting" &&
        membership(tx, request, row.position) === "denied";
      return Result.succeed({ source: request, reporter: revoked ? host : undefined });
    });
    const { runner } = yield* Effect.scoped(
      stamped(Context.make(Ledger, ledger), reporter ?? source.senders, build),
    );
    return yield* transaction(runner, (tx, prefix) => {
      const { request, position, m, row } = load(tx, prefix, post, send);
      if (!Equal.equals(source, request)) throw new Error("changed mention");
      return Result.succeed(decide(tx, request, m, position, row, rooms, reporter));
    });
  });
  const watch = Effect.gen(function* () {
    const pending = new Map<string, { request: PostAttempt; m: Mention }>();
    let seen = Revision.make(0);
    let through = 0;
    const cycle = Effect.gen(function* () {
      const changes = yield* transaction(ledger, (tx, prefix) => {
        const { revision, position } = tx.head(decisions);
        const posts =
          revision === seen
            ? []
            : [...records(tx, prefix, owner).items.values()].filter(
                (item) => item.position > through && item.decision?._tag === "posted",
              );
        return Result.succeed({ revision, posts, position });
      });
      for (const { request } of changes.posts) {
        for (const m of request.mentions) pending.set(keyOf(m.send), { request, m });
      }
      seen = changes.revision;
      through = changes.position;
      const streams = new Set([decisions]);
      if (pending.size) {
        for (const stream of [tree, Permissions.STREAM, Identity.STREAM]) streams.add(stream);
        for (const { request, m } of pending.values()) {
          streams.add("os/rooms/" + request.room);
          if (m.target._tag === "found") streams.add(ProcessLedger.streamOf(m.target.to.name));
        }
      }
      const waits = yield* ledger
        .transaction((tx) =>
          [...streams].map((stream) =>
            ledger.wait(stream, stream === decisions ? seen : tx.head(stream).revision),
          ),
        )
        .pipe(Effect.mapError(unavailable));
      for (const [key, { request, m }] of pending) {
        const result = yield* Effect.result(recover(request.send, m.send));
        if (Result.isSuccess(result) && result.success._tag !== "waiting") pending.delete(key);
      }
      yield* Effect.raceAll(waits).pipe(
        Effect.timeoutOption(recheck),
        Effect.mapError(unavailable),
      );
    });
    return yield* Effect.forever(
      cycle.pipe(Effect.catchTag("SendFailed", () => Effect.sleep(recheck))),
    );
  });
  return { recover, watch };
}
