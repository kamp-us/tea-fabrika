import { EntryId, Revision, type Ledger, type Transaction } from "@kalfa/ledger";
import { Effect, Equal, Option, Result, Schema, Semaphore } from "effect";

import { readersOf } from "./Access.ts";
import { transaction, unavailable } from "./PostLedger.ts";
import { Read } from "./Read.ts";
import type { roomClient } from "./RoomPages.ts";
import { fingerprint, PostRow, type PostAttempt } from "./RoutingLedger.ts";
import { failure, stamp } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

const Mode = Schema.Literals(["mentions", "all", "quiet"]);
const Saved = Schema.Struct({
  read: Read,
  join: EntryId,
  start: Revision,
  mark: Schema.NullOr(Schema.Struct({ entry: EntryId, revision: Revision })),
  mode: Mode,
  consumed: Revision,
  /** Posts through here have had their one chance to alert. */
  alerted: Revision,
});
const decode = Schema.decodeUnknownSync(Saved, strict);
type Saved = typeof Saved.Type;
const Action = Schema.Union([
  Schema.Struct({ mode: Mode }),
  Schema.Struct({
    revision: Schema.Natural,
    through: Schema.String,
    displayed: Schema.Array(Schema.String),
  }),
]);
type Action = typeof Action.Type;
const valid = Schema.decodeUnknownOption(Action, strict);
type Post = NonNullable<Saved["mark"]> & { mine: boolean; removed: boolean; mentioned: boolean };
const scope = ({ project, computer, room, readers }: Read) => [project, computer, room, readers];
const key = (revision: number, value: Saved, writers: PostAttempt["senders"]) =>
  EntryId.make(fingerprint([revision, value, writers]));

function latest(tx: Transaction, stream: string, read: Read) {
  const { revision, position } = tx.head(stream);
  if (!revision) return;
  const row = tx.read(stream, Revision.make(revision - 1)).entries[0];
  if (
    !row ||
    row.stream !== stream ||
    row.type !== "unread" ||
    row.revision !== revision ||
    row.position !== position ||
    !Equal.equals(row.metadata.writer, { _tag: "runner" })
  )
    throw new Error("invalid private read stamp");
  const writers = Option.getOrThrow(stamp(row.metadata.identity)).senders;
  const value = decode(row.body);
  if (
    !Equal.equals(readersOf(writers), read.readers) ||
    row.id !== key(revision, value, writers) ||
    !Equal.equals(scope(value.read), scope(read)) ||
    value.start > value.consumed ||
    value.alerted > value.consumed ||
    (value.mark && (value.mark.revision <= value.start || value.mark.revision > value.consumed))
  )
    throw new Error("invalid private read position");
  return value;
}

// One prompt owns this cursor. The writer can hold rows behind history or a question,
// so neither its cursor nor its personal-only pages can supply the count.
export function unread<R>(
  client: ReturnType<typeof roomClient<R>>,
  writer: Effect.Effect<Ledger["Service"]>,
  senders: PostAttempt["senders"],
  read: Read,
) {
  const stream = "os/post-unread/" + fingerprint(scope(read));
  const posts = new Map<string, Post>();
  let join: EntryId | undefined;
  let covered = Revision.make(0);
  // The head at the last answer, and whether the connection has held since then.
  let heard = Revision.make(0);
  let live = false;
  const observe = Effect.fnUntraced(function* (action: Action | undefined, alert: boolean) {
    const { state, head } = yield* client.membership(read);
    if (state._tag === "away") {
      join = undefined;
      posts.clear();
      return;
    }
    const continuing = join === state.join;
    if (!continuing) {
      join = state.join;
      covered = state.start;
      posts.clear();
    }
    if (covered > head) return yield* unavailable();
    while (covered < head) {
      const page = yield* client
        .page({ _tag: "updates", read, join: state.join, after: covered, head })
        .pipe(
          // Another prompt may have left during this refresh. If the read itself is
          // gone, the next membership answer says so.
          Effect.catchIf((cause) => cause.reason === "denied", unavailable),
        );
      if (!Equal.equals(page.state, state) || page.lastRemoval > head) return yield* unavailable();
      for (const row of page.rows) {
        if (
          !PostRow.guards.posted(row) ||
          row.position <= read.since ||
          row.revision <= state.start
        )
          continue;
        posts.set("post:" + row.entry, {
          entry: row.entry,
          revision: row.revision,
          mine: Equal.equals(readersOf([row.author])[0], read.readers[0]),
          removed: row.removed !== undefined,
          mentioned: !!row.mentioned,
        });
      }
      covered = page.through;
    }
    const result = yield* transaction(yield* writer, (tx) => {
      const saved = latest(tx, stream, read);
      // A later prompt may already have committed a newer observation.
      if (
        saved &&
        (saved.start > state.start || saved.read.since > read.since || saved.consumed > head)
      )
        return Result.fail(unavailable());
      const current =
        saved?.join === state.join && Equal.equals(saved.read, read) ? saved : undefined;
      let mark = current?.mark ?? null;
      if (mark && posts.get("post:" + mark.entry)?.revision !== mark.revision)
        return Result.fail(unavailable());
      const after = mark?.revision ?? state.start;
      const remaining = Array.from(posts).filter(
        ([, p]) => !p.mine && !p.removed && p.revision > after,
      );
      let gap = false;
      // Where the unread part is. A choice can also be refused with nothing left to read.
      let missed: "above" | "below" | undefined;
      if (action && "through" in action) {
        const end = posts.get(action.through);
        const shown = new Set(action.displayed);
        if (action.revision !== state.revision || !end) gap = true;
        else if (remaining.some(([id, p]) => p.revision < end.revision && !shown.has(id))) {
          gap = true;
          missed = "above";
        } else if (!shown.has(action.through)) {
          gap = true;
          if (end.revision > after) missed = "below";
        } else if (end.revision > after) mark = { entry: end.entry, revision: end.revision };
      }
      const prior = saved?.mode ?? "mentions";
      const mode = action && "mode" in action ? action.mode : prior;
      // Only a prompt that was following can use up an alert. One that opens or
      // reconnects leaves it to the others. A new setting settles everything before it.
      const following = alert && continuing && !!current;
      const next: Saved = {
        read,
        join: state.join,
        start: state.start,
        mode,
        mark,
        consumed: head,
        alerted: current && !following && mode === prior ? current.alerted : head,
      };
      if (!Equal.equals(saved, next)) {
        const id = key(tx.head(stream).revision + 1, next, senders);
        Result.getOrThrow(tx.append(stream, id, { type: "unread", body: next }));
      }
      let alerts = 0,
        mentions = 0,
        unread = 0;
      const flags: string[] = [];
      for (const [id, p] of remaining) {
        if (p.revision <= (mark?.revision ?? state.start)) continue;
        unread++;
        if (p.mentioned) mentions++;
        if (mode === "all" || (mode === "mentions" && p.mentioned)) flags.push(id);
        if (
          following &&
          p.revision > Math.max(heard, current.alerted) &&
          (prior === "all" || (prior === "mentions" && p.mentioned))
        )
          alerts++;
      }
      return Result.succeed({ unread, mentions, mode, flags, alerts, gap, missed });
    });
    live = true;
    heard = head;
    return result;
  });
  const refresh = Effect.fnUntraced(function* (action: Action | undefined, recovering: boolean) {
    if (action !== undefined && Option.isNone(valid(action))) return yield* failure("invalid");
    const alert = live && !recovering;
    live = false;
    return yield* observe(action, alert).pipe(
      Effect.tapError(({ reason, connection }) =>
        Effect.sync(() => {
          // Losing a race to another prompt or a removal is no break in the connection.
          if (reason === "unavailable" && !connection) live = alert;
        }),
      ),
    );
  }, Semaphore.makeUnsafe(1).withPermit);
  return (action?: Action, recovering = false) => refresh(action, recovering);
}
