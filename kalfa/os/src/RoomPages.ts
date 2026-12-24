import type { RoomDoor } from "@kalfa/kernel";
import type { Transaction } from "@kalfa/ledger";
import { Effect, Equal, Option, Result, Stream } from "effect";

import { readersOf } from "./Access.ts";
import { projectMentions } from "./Mentions.ts";
import type { MentionStates } from "./MentionTurns.ts";
import { type projectRoom, type Records, unavailable } from "./PostLedger.ts";
import type { Read } from "./Read.ts";
import {
  Membership,
  PostRow,
  type Owner,
  type Change,
  type Pull,
  type PostAttempt,
  type RoomOperation,
  type RoomOutcome,
} from "./RoutingLedger.ts";
import { failure, keyOf, type SendFailed } from "./Send.ts";

type Chain = PostAttempt["senders"];
type Dispatch<R> = (op: RoomOperation) => Effect.Effect<RoomOutcome, SendFailed, R>;
type Page = Extract<RoomOutcome, { _tag: "roomPage" }>;
/** A page ends once its words are this long. */
const pageSize = 200_000;
const follows = (request: Pull, state: Membership) =>
  !("join" in request) ||
  (Membership.guards.joined(state) && request.join === state.join && request.after >= state.start);
const mine = (read: Read, author: PostRow["author"]) =>
  Equal.equals(readersOf([author])[0], read.readers[0]);

/** Whether this post is an agent's answer to a mention that this reader wrote. */
export const isAnswerTo = (
  items: Records["items"],
  post: PostAttempt | undefined,
  reader: Read["readers"][0],
) => {
  const asked = post?.answers && items.get(keyOf(post.answers.post))?.request;
  return !!asked && Equal.equals(readersOf(asked.senders)[0], reader);
};

export function roomPage(
  tx: Transaction,
  stream: string,
  { items, unposted }: Records,
  room: ReturnType<typeof projectRoom>,
  origin: Owner,
  senders: Chain,
  request: Pull,
  gate: RoomDoor["Service"],
  most = 100,
  states?: () => ReturnType<MentionStates>,
) {
  const { read, after } = request;
  const current = tx.head(stream).revision;
  const head = request.head ?? current;
  if (head > current || after > head) return Result.fail(failure("invalid"));
  const state = room.members.current(senders);
  if (!follows(request, state)) return Result.fail(failure("denied"));
  // An older computer reads neither, and would drop the connection over them.
  const turnOf = request.answers && states?.();
  const answersMe = ({ send }: Pick<PostRow, "send">) =>
    !!request.answers && isAnswerTo(items, items.get(keyOf(send))?.request, read.readers[0]);
  const project = (row: typeof PostRow.cases.posted.Type) => {
    const { request, position } = items.get(keyOf(row.send))!;
    return projectMentions(tx, gate, senders, row, request, position, turnOf);
  };
  const entries: Page["entries"][number][] = [];
  let through = after;
  // One read of the Ledger gives a few rows, so a page takes several. It stops at the size of its words, since it is one message.
  for (let size = 0; through < head && entries.length < most && size < pageSize;) {
    const limit = Math.min(head - through, most - entries.length);
    const rows = tx.read(stream, through, { limit }).entries;
    if (!rows.length) return Result.fail(unavailable());
    for (const entry of rows) {
      if (entry.revision !== through + 1) return Result.fail(unavailable());
      through = entry.revision;
      const key = room.occurrences.get(through);
      // What is shown must still be in the Ledger as it was when it was kept.
      if (!room.still(entry)) return Result.fail(unavailable());
      const row = key === undefined ? undefined : room.visible.get(key);
      const wanted =
        row &&
        (request._tag !== "personal" ||
          row.removed !== undefined ||
          mine(read, row.author) ||
          answersMe(row));
      const shown = wanted ? (entry.type === "posted" ? room.shown(key!) : row) : undefined;
      entries.push(
        shown
          ? { ...project(shown), ...(answersMe(shown) ? { answer: true as const } : {}) }
          : null,
      );
      size += shown?.words?.length ?? 0;
      if (size >= pageSize) break;
    }
  }
  const privateRows: PostRow[] = [];
  const reports: (typeof PostRow.cases.posted.Type)[] = [];
  if (through === head) {
    // A private mention decision can change without a new room revision.
    for (const key of room.mentioned) {
      const row = room.visible.get(key)!;
      if (row.revision > head) continue;
      const report = project(row);
      if (report.mentions?.length) reports.push(report);
    }
    for (const { request: r, decision } of unposted.get(read.room)?.values() ?? []) {
      if (decision && "entry" in decision) continue;
      if (!Equal.equals(read.readers, readersOf(r.senders))) continue;
      // An undecided preparation belongs to the original sender on this computer.
      if (!decision && (!Equal.equals(r.origin, origin) || !Equal.equals(r.senders, senders)))
        continue;
      privateRows.push({
        ...(decision ?? { _tag: "pending" as const }),
        room: r.room,
        author: r.senders[0],
        send: r.send,
        sentAt: r.sentAt,
      });
    }
  }
  return Result.succeed<Page>({
    _tag: "roomPage",
    lastRemoval: room.lastRemoval,
    request,
    state,
    head,
    through,
    entries,
    privateRows,
    reports,
  });
}

export function roomClient<R>(
  issuer: Change["send"]["issuer"],
  senders: Chain,
  exchange: Dispatch<R>,
  load: Effect.Effect<Pick<Records, "items">, SendFailed>,
) {
  const membership = Effect.fnUntraced(function* (read: Read) {
    const answer = yield* exchange({ _tag: "membership", read });
    if (
      answer._tag !== "membership" ||
      !Equal.equals(answer.read, read) ||
      !Equal.equals(readersOf(senders), read.readers)
    )
      return yield* unavailable();
    return answer;
  });
  const change = Effect.fnUntraced(function* (
    input: Omit<Change, "send"> & Pick<Change["send"], "local">,
  ) {
    const { local, ...fields } = input;
    const change = { ...fields, send: { issuer, local } };
    const answer = yield* exchange({ _tag: "changeMembership", change });
    if (answer._tag !== "changedMembership" || !Equal.equals(answer.change, change))
      return yield* unavailable();
    return answer.result;
  });
  const page = Effect.fnUntraced(function* (request: Pull) {
    const { read, after } = request;
    const answer = yield* exchange({ _tag: "page", request });
    if (answer._tag !== "roomPage" || !Equal.equals(answer.request, request))
      return yield* unavailable();
    const { head, through, state, entries, privateRows } = answer;
    if (
      (request.head !== undefined && head !== request.head) ||
      through > head ||
      through !== after + entries.length ||
      (after < head && !entries.length) ||
      !follows(request, state)
    )
      return yield* unavailable();
    const rows: PostRow[] = [];
    for (const [index, row] of entries.entries()) {
      if (!row) continue;
      const revision = after + index + 1;
      if (
        row.room !== read.room ||
        row.entry !== keyOf(row.send) ||
        row.stream !== "os/rooms/" + read.room ||
        (row.removed !== undefined
          ? row.words !== undefined || row.revision > revision
          : row.words === undefined ||
            row.revision !== revision ||
            (request._tag === "personal" && !mine(read, row.author) && !row.answer)) ||
        (row.answer && !request.answers)
      )
        return yield* unavailable();
      rows.push(row);
    }
    // A posted attempt may be on any earlier page, even before this pull.
    // Show pending only while both the project and this computer are undecided.
    const local = privateRows.some(PostRow.guards.pending) ? yield* load : undefined;
    for (const row of privateRows) {
      if (
        row.room !== read.room ||
        PostRow.guards.posted(row) ||
        !mine(read, row.author) ||
        row.words !== undefined
      )
        return yield* unavailable();
      if (PostRow.guards.pending(row)) {
        const item = local?.items.get(keyOf(row.send));
        if (!item || item.decision) continue;
        const r = item.request;
        if (
          r.room !== read.room ||
          r.send.issuer !== issuer ||
          !Equal.equals(r.senders, senders) ||
          !Equal.equals(row.author, r.senders[0]) ||
          row.sentAt !== r.sentAt
        )
          return yield* unavailable();
      }
      rows.push(row);
    }
    for (const row of answer.reports) {
      if (
        row.room !== read.room ||
        row.words !== undefined ||
        row.revision > head ||
        row.entry !== keyOf(row.send) ||
        row.stream !== "os/rooms/" + read.room
      )
        return yield* unavailable();
    }
    const now = yield* membership(read);
    if (!follows(request, now.state) || now.head < head) return yield* failure("denied");
    // Even a removal past the frozen head can erase words in this page.
    if (answer.lastRemoval !== now.lastRemoval) return yield* unavailable();
    return {
      read,
      after,
      state: now.state,
      head,
      through,
      rows,
      reports: answer.reports,
      current: now.head,
      lastRemoval: now.lastRemoval,
    };
  });
  const pages = (request: Pull) =>
    Stream.paginate(request, (pull) =>
      page(pull).pipe(
        // A duplicated or out-of-order reply cannot advance the cursor. Retry
        // the missing range once, then leave it for the next wake.
        Effect.retry({
          times: 1,
          while: (cause) => cause.reason === "unavailable" && !cause.connection,
        }),
        Effect.map(
          (p) =>
            [
              [p],
              p.through === p.head
                ? Option.none()
                : Option.some({ ...pull, after: p.through, head: p.head }),
            ] as const,
        ),
      ),
    );
  return { membership, change, page, pages };
}
