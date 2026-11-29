// LogIssue.layer: the sev log kept on one GitHub issue labeled `sev-log`, through Rest, so a sev
// outlives the container or laptop it began in. Any session reads the same log, writes to it, and
// can take over the cancel loop (`sev.ts loop`). The issue holds every sev, sev0 and sev1 alike.
//
// Where each line goes:
//   - a command's line (`open`, `next`, `allow`, `fix`, `close`) is one comment of its own
//   - a cancel loop's lines, from its `looping` line on, go into one comment of that loop, edited
//     after each line and each beat; when it would pass GitHub's size for a comment it goes on in a
//     new one. A loop writes a line each beat GitHub fails, so one comment per line would flood the issue
//   - the loop's heartbeat is a marker in its comment, `<!-- beat <time> -->`, rewritten each beat
//
// Reading: every comment carrying the mark, by an author GitHub calls `OWNER`, `MEMBER` (of the
// organization) or `COLLABORATOR`, so a stranger's comment on the public issue never opens, closes or
// allows anything. Lines are put in order on GitHub's clock, one clock for every session: a command's
// line at its comment's time, and a loop's line at its own `at` moved by how far its machine's clock
// is from GitHub's, measured on the loop's first comment. A read asks only for the comments changed
// since the last one (the route's `since`), and is kept for `fresh`, so a loop that reads every second
// asks GitHub once in that time. A command reads anew right before it writes. A read GitHub fails is
// not asked again before `fresh` has passed.
//
// A loop's line or beat that GitHub fails to take is kept, with every comment it changed, and sent
// with the next edit, and the loop goes on: losing the loop to a failed comment edit is worse than a
// late line. A command's line that fails fails the command. The issue is made at the first write when
// none carries the label; a closed one is refused, never replaced (a closed log would lose its sev),
// and so are two open ones. SEV_LOG_ISSUE picks one by number.
//
// Today's lead tooling; it is not product.
import {
  Array as Arr,
  Clock,
  Console,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Order,
  Schema,
  String as Str,
} from "effect";
import { Log, LogError, type Store } from "./Log.ts";
import * as Rest from "./Rest.ts";

/** The label of the issue that holds the sev log. */
export const LABEL = "sev-log";

/** The first line of a command's comment. */
export const MARK = "<!-- sev-log -->";

/** The first line of a cancel loop's comment. */
export const LOOP_MARK = "<!-- sev-log loop -->";

/** The most text one comment of a loop holds before the next goes on: GitHub takes 65,536. */
export const CAP = 60_000;

/** The most pages of comments one read takes: 20,000 comments. */
const MOST = 200;

/** GitHub's author associations whose comments are read: the repo's owner, a member of its organization, a collaborator. */
const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"] as const;

/** One comment as GitHub's REST API gives it. */
const CommentRow = Schema.Struct({
  id: Schema.Finite,
  body: Schema.String,
  author_association: Schema.String,
  created_at: Schema.String,
  updated_at: Schema.String,
});

export type Comment = typeof CommentRow.Type;

const Comments = Schema.fromJsonString(Schema.Array(CommentRow));

const OneComment = Schema.fromJsonString(CommentRow);

/** One comment of the log, read: its lines, its beat when it is a loop's, and GitHub's time for it. */
export type Read = {
  readonly id: number;
  readonly loop: boolean;
  readonly lines: ReadonlyArray<string>;
  readonly beat: Option.Option<string>;
  /** When GitHub made the comment, in ms; for this process's loop comment not made yet, its first line's time. */
  readonly created: number | null;
};

const BLOCK = /```jsonl\n([\s\S]*?)\n```/;

const BEAT = /<!-- beat (\S+) -->/;

/** Milliseconds since 1970 of an ISO time; `null` when it reads as none. */
const millis = (at: string): number | null =>
  Option.match(DateTime.make(at), { onNone: () => null, onSome: DateTime.toEpochMillis });

/** A comment's lines and beat; none when it is no comment of the log, or by an author not trusted. */
export const readComment = (comment: Comment): Option.Option<Read> => {
  const loop = comment.body.startsWith(LOOP_MARK);

  if (!(loop || comment.body.startsWith(MARK)) || !Arr.contains(TRUSTED, comment.author_association)) {
    return Option.none();
  }

  const block = BLOCK.exec(comment.body)?.[1] ?? "";

  return Option.some({
    id: comment.id,
    loop,
    lines: Arr.filter(Str.split(block, "\n"), (line) => Str.trim(line) !== ""),
    beat: loop ? Option.fromNullishOr(BEAT.exec(comment.body)?.[1]) : Option.none(),
    created: millis(comment.created_at),
  });
};

const At = Schema.fromJsonString(Schema.Struct({ at: Schema.String }));

/** When a line says it was written, in ms; `null` when it names no time. */
const writtenAt = (line: string): number | null =>
  Option.match(Schema.decodeOption(At)(line), { onNone: () => null, onSome: (l) => millis(l.at) });

type Placed = { readonly line: string; readonly at: number; readonly id: number; readonly i: number };

const byPlace: Order.Order<Placed> = Order.combine(
  Order.mapInput(Order.Number, (p: Placed) => p.at),
  Order.combine(
    Order.mapInput(Order.Number, (p: Placed) => p.id),
    Order.mapInput(Order.Number, (p: Placed) => p.i),
  ),
);

/**
 * Every line of the comments, on GitHub's clock. A command's line is at its comment's time. A loop's
 * line is at its own time moved by the loop's offset: its comment's time less its first line's own
 * time. Lines at the same time keep the order of the comments' ids, then of their place.
 */
export const ordered = (reads: ReadonlyArray<Read>): ReadonlyArray<string> => {
  const placed = Arr.flatMap(reads, (r): Array<Placed> => {
    const first = r.lines[0] === undefined ? null : writtenAt(r.lines[0]);
    const offset = r.loop && r.created !== null && first !== null ? r.created - first : 0;

    return Arr.map(r.lines, (line, i) => ({
      line,
      at: r.loop ? (writtenAt(line) ?? 0) + offset : (r.created ?? writtenAt(line) ?? 0),
      id: r.id,
      i,
    }));
  });

  return Arr.map(Arr.sort(placed, byPlace), (p) => p.line);
};

/** The newest beat of any loop's comment. */
export const newestBeat = (reads: ReadonlyArray<Read>): Option.Option<string> =>
  Arr.reduce(reads, Option.none<string>(), (top, r) =>
    Option.isNone(r.beat) ? top : Option.isSome(top) && top.value >= r.beat.value ? top : r.beat,
  );

/** A command's comment: one line. */
export const commandBody = (line: string, tag: string): string =>
  `${MARK}\nOne line of the sev log, \`${tag}\`, written by \`sev.ts\`.\n\n\`\`\`jsonl\n${line}\n\`\`\`\n`;

/** A loop's comment: its lines and its beat. */
export const loopBody = (lines: ReadonlyArray<string>, beat: Option.Option<string>): string => {
  const said = Option.match(beat, {
    onNone: () => "It has not beaten yet.",
    onSome: (at) => `Its last beat was ${at}.`,
  });

  const marker = Option.match(beat, { onNone: () => "", onSome: (at) => `<!-- beat ${at} -->\n` });

  return `${LOOP_MARK}\n${marker}The lines of one cancel loop, written by \`sev.ts loop\`. ${said}\n\n\`\`\`jsonl\n${Arr.join(lines, "\n")}\n\`\`\`\n`;
};

/** What the issue's body says, for a person who opens it. */
const ISSUE_BODY =
  "The sev log: every sev0's and sev1's facts, one comment per command and one per cancel loop, written by " +
  "`.agents/skills/sev/scripts/sev.ts`. Do not edit or delete a comment here, and do not close this issue: the sev " +
  "script folds the level from them. Read it with `node .agents/skills/sev/scripts/sev.ts status`.";

const Issues = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({ number: Schema.Finite, state: Schema.String, pull_request: Schema.optional(Schema.Unknown) }),
  ),
);

const Made = Schema.fromJsonString(Schema.Struct({ number: Schema.Finite }));

/** One comment of this process's loop: its id and time once GitHub made it, its lines, and whether GitHub lacks a change. */
type Mine = { id: number | null; created: number | null; lines: Array<string>; dirty: boolean };

/**
 * The store. `repo` is `owner/name`; `pinned` is the issue's number when SEV_LOG_ISSUE names one;
 * `fresh` is how long a read is kept.
 */
export const make = (repo: string, pinned: Option.Option<number>, fresh: Duration.Duration) =>
  Effect.gen(function* () {
    const rest = yield* Rest.Rest;
    let issue: Option.Option<number> = pinned;
    // Every comment read so far, by id, and the newest `updated_at` among them: the next read's `since`.
    const kept = new Map<number, Read>();
    let since: string | null = null;
    let readAt: number | null = null;
    let failedAt: { readonly at: number; readonly error: LogError } | null = null;
    const mine: Array<Mine> = [];
    let beat: Option.Option<string> = Option.none();

    const failed = (e: Rest.RestError) => LogError.make({ reason: `the sev log issue: ${e.reason}` });

    /** A call's GitHub failure or unread answer, as the log's error. */
    const toLog = (e: LogError | Rest.RestError | Schema.SchemaError): LogError =>
      e._tag === "LogError"
        ? e
        : e._tag === "RestError"
          ? failed(e)
          : LogError.make({ reason: "GitHub answered the sev log in a shape we do not read" });

    const asLog = Effect.mapError(toLog);

    /** The issue labeled `sev-log`, when there is one; refused when it is closed, or when two are open. */
    const find = Effect.gen(function* () {
      if (Option.isSome(issue)) {
        return issue;
      }

      const body = yield* rest.call("GET", `repos/${repo}/issues?labels=${LABEL}&state=all&per_page=100`);
      const rows = Arr.filter(yield* Schema.decodeEffect(Issues)(body), (r) => r.pull_request === undefined);
      const open = Arr.filter(rows, (r) => r.state === "open");

      if (open.length > 1) {
        return yield* LogError.make({
          reason: `${open.length} open issues carry ${LABEL} (${Arr.join(
            Arr.map(open, (r) => `#${r.number}`),
            ", ",
          )}): close all but one, or set SEV_LOG_ISSUE`,
        });
      }

      if (open.length === 0 && rows.length > 0) {
        return yield* LogError.make({
          reason: `the sev log issue #${rows[0]?.number} is closed: reopen it, or set SEV_LOG_ISSUE to the one meant`,
        });
      }

      issue = Option.map(Arr.head(open), (r) => r.number);

      return issue;
    });

    /** The issue, made with its label when none carries it. */
    const ensure = Effect.gen(function* () {
      const found = yield* find;

      if (Option.isSome(found)) {
        return found.value;
      }

      // 422 when the label is there already: that is the label wanted.
      yield* Effect.catchIf(
        rest.call("POST", `repos/${repo}/labels`, { name: LABEL, color: "b60205" }),
        (e) => e.status === 422,
        () => Effect.succeed(""),
      );

      const made = yield* rest.call("POST", `repos/${repo}/issues`, {
        title: "sev log",
        body: ISSUE_BODY,
        "labels[]": LABEL,
      });

      const number = (yield* Schema.decodeEffect(Made)(made)).number;
      issue = Option.some(number);
      yield* Console.log(`sev: made the sev log issue #${number}`);

      return number;
    });

    /**
     * Keeps one comment as read; a comment that is no longer one of the log is dropped. Only a read
     * moves `since`: a comment this session made says nothing of others made before it.
     */
    const keep = (c: Comment, fromRead = true) => {
      const one = readComment(c);

      if (Option.isSome(one)) {
        kept.set(c.id, one.value);
      } else {
        kept.delete(c.id);
      }

      if (fromRead) {
        since = since === null || c.updated_at > since ? c.updated_at : since;
      }
    };

    /** How far back of the newest change a read asks again: a comment GitHub stamped just before it may land after. */
    const OVERLAP = 60_000;

    /** The comments changed since the last read, kept by id. */
    const fetch = Effect.gen(function* () {
      const found = yield* find;

      if (Option.isNone(found)) {
        return;
      }

      const from = since === null ? null : millis(since);

      const changed =
        from === null ? "" : `?since=${encodeURIComponent(DateTime.formatIso(DateTime.makeUnsafe(from - OVERLAP)))}`;

      const bodies = yield* Rest.pages(`repos/${repo}/issues/${found.value}/comments${changed}`, MOST).pipe(
        Effect.provideService(Rest.Rest, rest),
      );

      for (const body of bodies) {
        for (const c of yield* Schema.decodeEffect(Comments)(body)) {
          keep(c);
        }
      }
    });

    /** The comments, read anew when the last read is old or `anew`, with this process's loop lines as it holds them. */
    const reads = (anew: boolean) =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const hold = Duration.toMillis(fresh);

        if (failedAt !== null && now - failedAt.at < hold) {
          return yield* failedAt.error;
        }

        if (anew || readAt === null || now - readAt >= hold) {
          const done = yield* Effect.result(asLog(fetch));

          if (done._tag === "Failure") {
            failedAt = { at: now, error: done.failure };

            return yield* done.failure;
          }

          failedAt = null;
          readAt = now;
        }

        const ids = new Set(Arr.flatMap(mine, (m) => (m.id === null ? [] : [m.id])));
        const others = Arr.filter([...kept.values()], (r) => !ids.has(r.id));

        const own = Arr.map(mine, (m, i): Read => ({
          id: m.id ?? Number.MAX_SAFE_INTEGER - mine.length + i,
          loop: true,
          lines: m.lines,
          beat: i === mine.length - 1 ? beat : Option.none(),
          // A comment GitHub has not made yet is placed on this machine's clock.
          created: m.created ?? (m.lines[0] === undefined ? null : writtenAt(m.lines[0])),
        }));

        return [...others, ...own];
      });

    /** Sends each of this process's loop comments GitHub lacks a change of; the newest always, since its beat moves. */
    const send = Effect.gen(function* () {
      const number = yield* ensure;

      for (const [i, m] of mine.entries()) {
        const newest = i === mine.length - 1;
        const body = loopBody(m.lines, newest ? beat : Option.none());

        if (m.id === null) {
          const made = yield* Schema.decodeEffect(OneComment)(
            yield* rest.call("POST", `repos/${repo}/issues/${number}/comments`, { body }),
          );

          m.id = made.id;
          m.created = millis(made.created_at);
          m.dirty = false;
        } else if (m.dirty || newest) {
          yield* rest.call("PATCH", `repos/${repo}/issues/comments/${m.id}`, { body });
          m.dirty = false;
        }
      }
    });

    /** Sends the loop's comments; a failure is said and kept for the next send, and the loop goes on. */
    const sendOrSay = send.pipe(
      asLog,
      Effect.catch((e) => Console.error(`sev: ${e.reason}; the loop's lines go with its next edit`)),
    );

    const store: Store = {
      lines: (_home, anew) => Effect.map(reads(anew), ordered),
      append: (_home, line, tag) =>
        Effect.gen(function* () {
          if (tag === "looping") {
            mine.push({ id: null, created: null, lines: [line], dirty: true });
            beat = Option.none();

            // A loop that cannot write its first line does not start.
            return yield* asLog(send);
          }

          const last = mine.at(-1);

          if (last !== undefined) {
            if (loopBody([...last.lines, line], beat).length > CAP) {
              mine.push({ id: null, created: null, lines: [line], dirty: true });
            } else {
              last.lines.push(line);
              last.dirty = true;
            }

            return yield* sendOrSay;
          }

          const number = yield* asLog(ensure);

          const made = yield* rest
            .call("POST", `repos/${repo}/issues/${number}/comments`, { body: commandBody(line, tag) })
            .pipe(Effect.flatMap(Schema.decodeEffect(OneComment)), asLog);

          // The next read of this session holds the line it wrote, whatever it kept before.
          keep(made, false);
        }),
      beat: (_home, at) =>
        Effect.gen(function* () {
          if (mine.length === 0) {
            return;
          }

          beat = Option.some(at);
          yield* sendOrSay;
        }),
      lastBeat: () => Effect.map(reads(false), newestBeat),
    };

    return store;
  });

/** The store as a layer over `Log`. */
export const layer = (repo: string, pinned: Option.Option<number>, fresh: Duration.Duration) =>
  Layer.effect(Log, make(repo, pinned, fresh));
