import { isName, mentions } from "@kalfa/fabsh";
import { roomAt, type RoomDoor, TreeRefused } from "@kalfa/kernel";
import type { EntryId, Ledger, Prefix, Transaction } from "@kalfa/ledger";
import { Program, type Process } from "@kalfa/program";
import { Clock, Effect, Equal, Result, Schema } from "effect";

import { door, readersOf } from "./Access.ts";
import type { Fabsh } from "./Fabsh.ts";
import { jobRows } from "./JobRows.ts";
import { membership } from "./Membership.ts";
import { address, scopeOf } from "./MentionAccess.ts";
import { projectMentions } from "./Mentions.ts";
import { type MentionStates, ReadsSignedOut } from "./MentionTurns.ts";
import { oversize } from "./MessageSize.ts";
import { named } from "./Names.ts";
import type { Content } from "./PostContent.ts";
import {
  bodyOf,
  issuerOf,
  projectRoom,
  records,
  removalId,
  save,
  transaction,
  unavailable,
  valid,
} from "./PostLedger.ts";
import { access, proof, reader, type Read } from "./Read.ts";
import { exportRoom as history } from "./RoomExport.ts";
import type { Rooms } from "./RoomFlow.ts";
import { isAnswerTo, roomClient, roomPage } from "./RoomPages.ts";
import {
  type ExportChoice,
  fingerprint,
  type JobQuery,
  Membership,
  type Owner,
  type PostAttempt,
  type PostDecision,
  type PostRow,
  RoomOperation,
  type RoomOutcome,
} from "./RoutingLedger.ts";
import { authenticate, current, failure, keyOf, type SendFailed, tooLarge } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { strict } from "./TreeLedger.ts";
import { unread } from "./Unread.ts";

type Chain = PostAttempt["senders"];
type Send = PostAttempt["send"];
type Arrival = Extract<RoomOperation, { _tag: "post" | "settle" }>;
const conflict = () => Result.fail(failure("conflict"));
const denied = () => Result.fail(failure("denied"));
const namesOf = (request: PostAttempt) => request.mentions.map((m) => m.name);
// The same attempt must survive reconnect and a change of room permissions.
// Only the project keeps the original addresses. A read supplies the current reports.
const handoff = (request: PostAttempt): PostAttempt => ({
  ...request,
  mentions: request.mentions.map(({ name, send }) => ({ name, send, target: { _tag: "private" } })),
});
const own = (r: PostAttempt, origin: Owner, senders: Chain) =>
  Equal.equals(r.origin, origin) && Equal.equals(r.senders, senders);
const mine = (r: PostAttempt, senders: Chain) =>
  Equal.equals(readersOf(r.senders), readersOf(senders));
const treeError = (cause: { reason: string }) =>
  failure(
    cause.reason === "unavailable"
      ? "unavailable"
      : cause.reason === "unauthenticated"
        ? "unauthenticated"
        : "denied",
    cause,
  );

export function projectPosts(
  ledger: Ledger["Service"],
  place: typeof Process.Place.Type,
  origin: Owner,
  senders: Chain,
  content: Content,
  options: Fabsh = {},
  rooms?: Rooms,
  limit?: number,
  /** The most rows of the room that one page covers. */
  pageRows?: number,
  states?: MentionStates,
) {
  const { project, root: owner } = origin;
  const computer = { project, place };
  const check = <A>(
    step: (
      tx: Transaction,
      gate: RoomDoor["Service"],
      prefix?: Prefix,
    ) => Result.Result<A, SendFailed>,
  ) =>
    SendDoor.use((door) =>
      transaction(ledger, (tx, prefix) =>
        Result.flatMap(authenticate(tx, door, computer, senders), (gate) => step(tx, gate, prefix)),
      ),
    );
  const tree = reader(ledger, project, place, senders);
  const followJobs = jobRows(ledger, computer, senders, owner, rooms?.executable);
  const verify = (tx: Transaction, read: Read) =>
    Result.gen(function* () {
      const state = yield* Result.mapError(access(tx, project, senders), treeError);
      const now = yield* Result.mapError(
        proof(state, read.room, project, place, readersOf(senders)),
        treeError,
      );
      if (!Equal.equals(now, read)) return yield* denied();
    });
  const lookup = named(options, rooms, senders[0].actsFor);
  const resolve = Effect.fnUntraced(function* (room: string, name: string) {
    const target = yield* lookup(room, name);
    if (!target) return;
    const { to, registration, version } = target;
    return yield* check((tx) => {
      const actor = current(tx, to);
      return Result.succeed(
        actor && actor.holder.program === registration && actor.holder.version === version
          ? address(tx, project, to)
          : undefined,
      );
    });
  });
  const prepare = Effect.fnUntraced(function* (
    op: Extract<RoomOperation, { _tag: "preparePost" }>,
  ) {
    const { send, names, read, content } = op;
    const { room } = read;
    if (send.issuer !== issuerOf(origin) || !names.every(isName)) return yield* failure("invalid");
    const key = keyOf(send);
    const inspect = (tx: Transaction, gate: RoomDoor["Service"], prefix?: Prefix) =>
      Result.gen(function* () {
        yield* Result.mapError(
          roomAt(room, gate).read(() => undefined),
          treeError,
        );
        yield* verify(tx, read);
        if (tx.get("os/room-membership", key)._tag === "Some") return yield* conflict();
        const prior = records(tx, prefix, origin).items.get(key)?.request;
        if (
          prior &&
          (!own(prior, origin, senders) ||
            !Equal.equals(prior.read, read) ||
            prior.content !== content ||
            !Equal.equals(namesOf(prior), names))
        )
          return yield* conflict();
        return prior;
      });
    const before = yield* check(inspect);
    if (before) return before;
    const intents = yield* Effect.forEach(names, (name) =>
      Effect.gen(function* () {
        const result = yield* Effect.result(resolve(room, name));
        const target = Result.isFailure(result)
          ? { _tag: "unavailable" as const }
          : result.success
            ? result.success
            : { _tag: "missing" as const };
        return {
          name,
          send: { issuer: send.issuer, local: Program.DeliveryId.make(crypto.randomUUID()) },
          target,
        };
      }),
    );
    const request: PostAttempt = {
      project,
      owner,
      origin,
      send,
      senders,
      room,
      read,
      sentAt: yield* Clock.currentTimeMillis,
      operation: "post",
      version: 1,
      content,
      mentions: intents,
      reserved: true,
    };
    return yield* check((tx, gate, prefix) =>
      Result.map(inspect(tx, gate, prefix), (prior) => {
        if (prior) return prior;
        save(tx, "post-prepared", request);
        for (const m of request.mentions)
          Result.getOrThrow(
            tx.append("os/post-intents", keyOf(m.send), {
              type: "mention",
              body: { operation: fingerprint([request, m]) },
            }),
          );
        return request;
      }),
    );
  });
  const decide = (op: Arrival) =>
    check<PostDecision>((tx, gate, prefix) =>
      Result.gen(function* () {
        const { room, send } = op.request;
        if (!own(op.request, origin, senders) || send.issuer !== issuerOf(origin))
          return yield* conflict();
        const all = records(tx, prefix, origin);
        const key = keyOf(send);
        const saved = all.items.get(key);
        if (!saved) return yield* conflict();
        const { request } = saved;
        if (
          !Equal.equals(op.request, handoff(request)) &&
          (request.reserved || !Equal.equals(op.request, request))
        )
          return yield* conflict();
        if (
          op._tag === "post" &&
          (request.content !== fingerprint([send, op.words]) ||
            !Equal.equals(namesOf(request), mentions(op.words)))
        )
          return yield* conflict();
        const target = roomAt(room, gate);
        yield* Result.mapError(
          target.read((stream) =>
            projectRoom(tx, prefix, stream, all, content, origin).checkWords(),
          ),
          treeError,
        );
        if (saved.decision) return saved.decision;
        const finish = (decision: PostDecision) => {
          save(tx, "post-decisions", request, decision);
          return decision;
        };
        if (op._tag === "settle") return finish({ _tag: "notPosted" });
        const large = oversize(op.words, limit);
        if (large !== undefined) return yield* Result.fail(tooLarge(large));
        yield* verify(tx, request.read);
        for (const m of request.mentions) {
          if (m.target._tag === "found") scopeOf(tx, project, m.target, saved.position);
        }
        const result = target.write((stream) => {
          const { revision, position } = Result.getOrThrow(
            tx.append(stream, key, { type: "posted", body: bodyOf(request) }),
          );
          const decision = finish({ _tag: "posted", stream, entry: key, revision, position });
          content.put(request.content, op.words);
          return decision;
        });
        if (Result.isFailure(result)) {
          if (result.failure.reason !== "denied")
            return yield* Result.fail(treeError(result.failure));
          return finish({ _tag: "refused", reason: "denied" });
        }
        return result.success;
      }),
    );
  const exchange = Effect.fnUntraced(function* (
    value: RoomOperation,
  ): Effect.fn.Return<RoomOutcome, SendFailed, SendDoor> {
    const op = yield* Schema.decodeUnknownEffect(
      RoomOperation,
      strict,
    )(value).pipe(Effect.mapError((c) => failure("invalid", c)));
    if (RoomOperation.guards.exportRoom(op)) {
      const file = yield* history(
        { check, verify, origin, senders, content, place, rooms },
        op.read,
        op.choice,
      );
      return { _tag: "exported", attempt: op.attempt, file };
    }
    if (op._tag === "followJobs") {
      const { _tag, agent: _, ...query } = op;
      const membership = (read: Read) =>
        Effect.flatMap(exchange({ _tag: "membership", read }), (now) =>
          now._tag === "membership" ? Effect.succeed(now) : unavailable(),
        );
      const reply = yield* followJobs(query, {
        membership,
        proven: (read, step) =>
          check((tx, gate, prefix) =>
            Result.gen(function* () {
              yield* Result.mapError(
                roomAt(read.room, gate).read((name) => name),
                treeError,
              );
              yield* verify(tx, read);
              return yield* step(tx, prefix);
            }),
          ),
      });
      return { _tag: "jobRows", reply };
    }
    if (op._tag === "openRoom") {
      yield* check(() => Result.void);
      const { read } = yield* tree.open(op.path).pipe(Effect.mapError(treeError));
      return { _tag: "openedRoom", read };
    }
    if (op._tag === "preparePost")
      return { _tag: "preparedPost", request: handoff(yield* prepare(op)) };
    if (op._tag === "post" || op._tag === "settle")
      return { _tag: "postResult", decision: yield* decide(op) };
    const readsSignedOut = yield* ReadsSignedOut;
    return yield* check<RoomOutcome>((tx, gate, prefix) =>
      Result.gen(function* () {
        if (RoomOperation.isAnyOf(["changeMembership", "membership", "page"])(op)) {
          const read =
            "change" in op ? op.change.read : "request" in op ? op.request.read : op.read;
          const stream = yield* Result.mapError(
            roomAt(read.room, gate).read((name) => name),
            treeError,
          );
          yield* verify(tx, read);
          const all = records(tx, prefix, origin);
          const current = projectRoom(tx, prefix, stream, all, content, origin);
          if ("request" in op)
            return yield* roomPage(
              tx,
              stream,
              all,
              current,
              origin,
              senders,
              op.request,
              gate,
              pageRows,
              states && (() => states(tx, prefix, readsSignedOut)),
            );
          const { members, lastRemoval } = current;
          if ("change" in op) {
            const { change } = op;
            if (all.items.has(keyOf(change.send))) return yield* conflict();
            const result = yield* members.apply({ change, origin, senders });
            return { _tag: "changedMembership" as const, change, result };
          }
          return {
            _tag: "membership" as const,
            read,
            state: members.current(senders),
            head: tx.head(stream).revision,
            lastRemoval,
          };
        }
        const { room } = op;
        const all = records(tx, prefix, origin);
        const { items } = all;
        const inRoom = (stream: string) => projectRoom(tx, prefix, stream, all, content, origin);
        if (op._tag === "removePost") {
          const key = keyOf(op.send);
          const item = items.get(key);
          if (!item || item.request.room !== room || item.decision?._tag !== "posted")
            return yield* denied();
          const actors = readersOf(senders);
          const author = readersOf(item.request.senders)[0];
          const state = yield* Result.mapError(access(tx, project, senders), treeError);
          // Ownership is for this room alone. It lets the owner erase a known
          // post by id without returning its words or granting a room read.
          const authorize = (id: string) => {
            const owners = state.grants.index.get("room:" + id)?.get("owner");
            for (const actor of actors) {
              if (actor._tag === "human" && owners?.has("human:" + actor.id)) continue;
              if (!Equal.equals(actor, author))
                return Result.fail(new TreeRefused({ reason: "denied" }));
              const read = door(state.view, state.grants, [actor], state.project).check(id, "read");
              if (Result.isFailure(read)) return read;
            }
            return Result.void;
          };
          yield* Result.mapError(
            roomAt(room, { ...gate, remove: authorize }).remove((stream) => {
              const now = inRoom(stream);
              now.checkWords();
              const post = now.visible.get(key);
              if (!post) throw new Error("missing post");
              if (post.removed !== undefined) return;
              Result.getOrThrow(
                tx.append(stream, removalId(item.request), {
                  type: "removed",
                  body: { send: op.send, senders },
                }),
              );
              content.remove(item.request.content);
            }),
            treeError,
          );
          return { _tag: "removed" as const };
        }
        const current = yield* Result.mapError(roomAt(room, gate).read(inRoom), treeError);
        if (op._tag === "readPosts") {
          const visible = current.all();
          for (const [key, { request, decision }] of all.unposted.get(room) ?? []) {
            if (!mine(request, senders) || !decision || decision._tag === "posted") continue;
            visible.set(key, {
              ...decision,
              room,
              author: request.senders[0],
              send: request.send,
              sentAt: request.sentAt,
            });
          }
          const rows = [...visible.values()].map((row) => {
            if (row._tag !== "posted") return row;
            const { request, position } = items.get(keyOf(row.send))!;
            return projectMentions(tx, gate, senders, row, request, position);
          });
          return { _tag: "roomPosts" as const, rows };
        }
        current.checkWords();
        const key = keyOf(op.send);
        const item = items.get(key);
        if (!item || item.request.room !== room) return yield* denied();
        if (!mine(item.request, senders)) return yield* denied();
        return item.decision
          ? { _tag: "postResult" as const, decision: item.decision }
          : { _tag: "pending" as const };
      }),
    );
  });
  /** May these senders be told that the room has these new posts? Only while they may read it, and have joined or asked for one of them. */
  const joined = (room: string, posts: readonly EntryId[] = []) =>
    check((tx, gate, prefix) =>
      Result.gen(function* () {
        const stream = yield* Result.mapError(
          roomAt(room, gate).read((name) => name),
          treeError,
        );
        if (Membership.guards.joined(membership(tx, prefix, origin, stream).current(senders)))
          return true;
        if (!posts.length) return false;
        const { items } = records(tx, prefix, { _tag: "project", project, root: owner });
        const [me] = readersOf(senders);
        return posts.some((key) => isAnswerTo(items, items.get(key)?.request, me));
      }),
    );
  return {
    exchange,
    decide,
    joined,
    client: postClient(ledger, origin, senders, exchange, undefined, limit),
  };
}

type Dispatch<R> = (op: RoomOperation) => Effect.Effect<RoomOutcome, SendFailed, R>;
export function postClient<R>(
  ledger: Ledger["Service"],
  origin: Owner,
  senders: Chain,
  exchange: Dispatch<R>,
  writer?: Effect.Effect<Ledger["Service"]>,
  limit?: number,
  /** Posts a prompt is sending now. Clients that share saved attempts must share this. */
  sending = new Set<string>(),
) {
  const issuer = issuerOf(origin);
  // Later rows join the kept records. `open` is walked while they may, so it is copied. `items` answers for one id at a time, and a newer answer is right too.
  const load = transaction(ledger, (tx, prefix) => {
    const { items, open } = records(tx, prefix, origin, !!writer);
    return Result.succeed({ items, open: [...open] });
  });
  const room = roomClient(issuer, senders, exchange, load);
  const arrive = Effect.fnUntraced(function* (op: Arrival) {
    const result = yield* exchange({ ...op, request: handoff(op.request) });
    if (result._tag !== "postResult") return yield* unavailable();
    const { request } = op;
    const { decision } = result;
    if (
      decision._tag === "posted" &&
      (decision.stream !== "os/rooms/" + request.room || decision.entry !== keyOf(request.send))
    )
      return yield* unavailable();
    if (writer)
      yield* transaction(yield* writer, (tx, prefix) => {
        const previous = records(tx, prefix, origin, true).items.get(keyOf(request.send));
        if (
          !previous ||
          !Equal.equals(previous.request, request) ||
          (previous.decision && !Equal.equals(previous.decision, decision))
        )
          return conflict();
        if (!previous.decision) save(tx, "post-answers", request, decision);
        return Result.void;
      });
    return decision;
  });
  const open = Effect.fnUntraced(function* (path: string) {
    const result = yield* exchange({ _tag: "openRoom", path });
    if (
      result._tag !== "openedRoom" ||
      result.read.project !== origin.project ||
      !Equal.equals(result.read.readers, readersOf(senders))
    )
      return yield* unavailable();
    return result.read;
  });
  // Only a live handoff carries the body. Once dispatch is possible, losing
  // either reply leaves the same question for the next connection.
  const attempt = (op: Arrival) =>
    arrive(op).pipe(
      Effect.catchTag("SendFailed", (cause) =>
        cause.connection || cause.reason === "unavailable"
          ? Effect.succeed({ _tag: "pending" } as const)
          : Effect.fail(cause),
      ),
    );
  const submit = Effect.fnUntraced(function* (
    read: Read,
    local: Program.DeliveryId,
    words?: string,
  ) {
    const send = { issuer, local };
    const prior = (yield* load).items.get(keyOf(send));
    if (prior) {
      const { request } = prior;
      if (
        !own(request, origin, senders) ||
        !Equal.equals(read, request.read) ||
        (words !== undefined && fingerprint([send, words]) !== request.content)
      )
        return yield* failure("conflict");
      return yield* attempt({ _tag: "settle", request });
    }
    if (words === undefined) return yield* failure("invalid");
    const large = oversize(words, limit);
    if (large !== undefined) return yield* tooLarge(large);
    const names = mentions(words);
    const content = fingerprint([send, words]);
    const result = yield* exchange({ _tag: "preparePost", send, read, names, content });
    if (result._tag !== "preparedPost") return yield* unavailable();
    const { request } = result;
    if (
      !valid(request) ||
      !own(request, origin, senders) ||
      !Equal.equals(read, request.read) ||
      !Equal.equals(request.send, send) ||
      request.content !== content ||
      !Equal.equals(namesOf(request), names)
    )
      return yield* unavailable();
    const key = keyOf(send);
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => sending.add(key)),
      () =>
        Effect.gen(function* () {
          if (writer)
            yield* transaction(yield* writer, (tx) => {
              save(tx, "post-attempts", request);
              return Result.void;
            });
          return yield* attempt({ _tag: "post", request, words });
        }),
      () => Effect.sync(() => sending.delete(key)),
    );
  });
  const sync = Effect.gen(function* () {
    for (const [key, { request }] of (yield* load).open) {
      // Settling a post that has not left yet would close it before its words arrive.
      if (!sending.has(key) && own(request, origin, senders))
        yield* arrive({ _tag: "settle", request }).pipe(
          // Lost read access hides this outcome. Other rooms can still recover.
          Effect.catchTag("SendFailed", (cause) =>
            cause.reason === "denied" ? Effect.void : Effect.fail(cause),
          ),
        );
    }
  });
  const read = Effect.fnUntraced(function* (room: string) {
    const { open } = yield* load;
    const result = yield* exchange({ _tag: "readPosts", room });
    if (result._tag !== "roomPosts") return yield* unavailable();
    const rows = new Map<string, PostRow>(result.rows.map((row) => [keyOf(row.send), row]));
    for (const [key, { request }] of open) {
      if (request.room !== room || !own(request, origin, senders) || rows.has(key)) continue;
      rows.set(key, {
        _tag: "pending",
        room,
        send: request.send,
        author: request.senders[0],
        sentAt: request.sentAt,
      });
    }
    return [...rows.values()];
  });
  const lookup = Effect.fnUntraced(function* (room: string, send: Send) {
    const result = yield* exchange({ _tag: "lookupPost", room, send });
    if (result._tag === "postResult") return result.decision;
    if (result._tag === "pending") return result;
    return yield* unavailable();
  });
  const remove = Effect.fnUntraced(function* (room: string, send: Send) {
    const result = yield* exchange({ _tag: "removePost", room, send });
    if (result._tag !== "removed") return yield* unavailable();
  });
  const exportRoom = Effect.fnUntraced(function* (read: Read, choice: typeof ExportChoice.Type) {
    const attempt = crypto.randomUUID();
    const result = yield* exchange({ _tag: "exportRoom", read, choice, attempt });
    if (
      !("file" in result) ||
      result.attempt !== attempt ||
      result.file.room !== read.room ||
      result.file.format !== choice.format
    )
      return yield* unavailable();
    return result.file;
  });
  const followJobs = Effect.fnUntraced(function* (query: JobQuery) {
    const result = yield* exchange({ _tag: "followJobs", ...query });
    if (result._tag !== "jobRows") return yield* unavailable();
    return result.reply;
  });
  return {
    issuer,
    open,
    followJobs,
    submit,
    read,
    lookup,
    remove,
    sync,
    exportRoom,
    ...room,
    ...(writer && origin._tag === "personal"
      ? { unread: (read: Read) => unread(room, writer, senders, read) }
      : {}),
  };
}
export type PostClient<R> = ReturnType<typeof postClient<R>>;
