// LogIssue.layer: the sev log kept on one open GitHub issue labeled `sev-log`, through Rest, so a sev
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
// Reading: every comment carrying the mark, by an author who can push (GitHub's `OWNER`, `MEMBER`
// or `COLLABORATOR`), so a stranger's comment on the public issue never opens, closes or allows
// anything. Lines are put in the order of their `at`, since a loop's comment holds lines written
// between other comments. A read is kept for `fresh`, so a loop that reads the log every second
// asks GitHub once in that time; this process's own loop lines are always current.
//
// A loop's line or beat that GitHub fails to take is kept and sent with the next edit, and the loop
// goes on: losing the loop to a failed comment edit is worse than a late line. A command's line
// that fails fails the command. The issue is made at the first write when none is open; two open
// issues with the label are refused, and SEV_LOG_ISSUE picks one by number.
//
// Today's lead tooling; it is not product.
import { Array as Arr, Clock, Console, Duration, Effect, Layer, Option, Order, Schema, String as Str } from "effect";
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

/** The authors whose comments are read: those who can push to the repo. */
const TRUSTED = ["OWNER", "MEMBER", "COLLABORATOR"] as const;

/** One comment as GitHub's REST list gives it. */
const Comments = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ id: Schema.Finite, body: Schema.String, author_association: Schema.String })),
);

export type Comment = { readonly id: number; readonly body: string; readonly author_association: string };

/** One comment of the log, read: its lines, and its beat when it is a loop's. */
export type Read = { readonly id: number; readonly lines: ReadonlyArray<string>; readonly beat: Option.Option<string> };

const BLOCK = /```jsonl\n([\s\S]*?)\n```/;

const BEAT = /<!-- beat (\S+) -->/;

/** A comment's lines and beat; none when it is no comment of the log, or by an author who cannot push. */
export const readComment = (comment: Comment): Option.Option<Read> => {
  const loop = comment.body.startsWith(LOOP_MARK);

  if (!(loop || comment.body.startsWith(MARK)) || !Arr.contains(TRUSTED, comment.author_association)) {
    return Option.none();
  }

  const block = BLOCK.exec(comment.body)?.[1] ?? "";
  const beat = loop ? Option.fromNullishOr(BEAT.exec(comment.body)?.[1]) : Option.none();

  return Option.some({
    id: comment.id,
    lines: Arr.filter(Str.split(block, "\n"), (line) => Str.trim(line) !== ""),
    beat,
  });
};

const At = Schema.fromJsonString(Schema.Struct({ at: Schema.String }));

/** When a line was written, as it says; a line that names none sorts first. */
const writtenAt = (line: string): string =>
  Option.match(Schema.decodeOption(At)(line), { onNone: () => "", onSome: (l) => l.at });

/** Every line of the comments, in the order of their `at`; lines of the same time keep the comments' order. */
export const ordered = (reads: ReadonlyArray<Read>): ReadonlyArray<string> =>
  Arr.sort(
    Arr.flatMap(reads, (r) => r.lines),
    Order.mapInput(Order.String, writtenAt),
  );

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
  "`.agents/skills/sev/scripts/sev.ts`. Do not edit or delete a comment here: the sev script folds the level from them. " +
  "Read it with `node .agents/skills/sev/scripts/sev.ts status`.";

const Issues = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ number: Schema.Finite, pull_request: Schema.optional(Schema.Unknown) })),
);

const Made = Schema.fromJsonString(Schema.Struct({ number: Schema.Finite }));

const MadeComment = Schema.fromJsonString(Schema.Struct({ id: Schema.Finite }));

/** One comment of this process's loop: its id once GitHub made it, and its lines. */
type Mine = { id: number | null; lines: Array<string> };

/**
 * The store. `repo` is `owner/name`; `pinned` is the issue's number when SEV_LOG_ISSUE names one;
 * `fresh` is how long a read is kept.
 */
export const make = (repo: string, pinned: Option.Option<number>, fresh: Duration.Duration) =>
  Effect.gen(function* () {
    const rest = yield* Rest.Rest;
    let issue: Option.Option<number> = pinned;
    let kept: { readonly at: number; readonly reads: ReadonlyArray<Read> } | null = null;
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

    /** The open issue labeled `sev-log`, when there is one; refused when there are two. */
    const find = Effect.gen(function* () {
      if (Option.isSome(issue)) {
        return issue;
      }

      const body = yield* rest.call("GET", `repos/${repo}/issues?labels=${LABEL}&state=open&per_page=100`);
      const rows = Arr.filter(yield* Schema.decodeEffect(Issues)(body), (r) => r.pull_request === undefined);

      if (rows.length > 1) {
        return yield* LogError.make({
          reason: `${rows.length} open issues carry ${LABEL} (${Arr.join(
            Arr.map(rows, (r) => `#${r.number}`),
            ", ",
          )}): close all but one, or set SEV_LOG_ISSUE`,
        });
      }

      issue = Option.map(Arr.head(rows), (r) => r.number);

      return issue;
    });

    /** The issue, made with its label when none is open. */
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

    /** Every comment of the log on GitHub, read now. */
    const fetch = Effect.gen(function* () {
      const found = yield* find;

      if (Option.isNone(found)) {
        return [];
      }

      const bodies = yield* Rest.pages(`repos/${repo}/issues/${found.value}/comments`).pipe(
        Effect.provideService(Rest.Rest, rest),
      );

      const comments = (yield* Effect.forEach(bodies, (b) => Schema.decodeEffect(Comments)(b), {
        concurrency: "unbounded",
      })).flat();

      return Arr.getSomes(Arr.map(comments, readComment));
    });

    /** The comments, with this process's loop lines as it holds them now. */
    const reads = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const held = kept !== null && now - kept.at < Duration.toMillis(fresh) ? kept : { at: now, reads: yield* fetch };
      kept = held;

      const ids = new Set(Arr.flatMap(mine, (m) => (m.id === null ? [] : [m.id])));
      const others = Arr.filter(held.reads, (r) => !ids.has(r.id));

      const own = Arr.map(mine, (m, i): Read => ({
        id: m.id ?? -1 - i,
        lines: m.lines,
        beat: i === mine.length - 1 ? beat : Option.none(),
      }));

      return [...others, ...own];
    }).pipe(asLog);

    /** Sends this process's loop comments that changed: the newest always, since its beat moves. */
    const send = Effect.gen(function* () {
      const number = yield* ensure;

      for (const [i, m] of mine.entries()) {
        const body = loopBody(m.lines, i === mine.length - 1 ? beat : Option.none());

        if (m.id === null) {
          const made = yield* rest.call("POST", `repos/${repo}/issues/${number}/comments`, { body });
          m.id = (yield* Schema.decodeEffect(MadeComment)(made)).id;
        } else if (i === mine.length - 1) {
          yield* rest.call("PATCH", `repos/${repo}/issues/comments/${m.id}`, { body });
        }
      }
    });

    /** Sends the loop's comments; a failure is said and kept for the next send, and the loop goes on. */
    const sendOrSay = send.pipe(
      asLog,
      Effect.catch((e) => Console.error(`sev: ${e.reason}; the loop's lines go with its next edit`)),
    );

    const store: Store = {
      lines: () => Effect.map(reads, ordered),
      append: (_home, line, tag) =>
        Effect.gen(function* () {
          if (tag === "looping") {
            mine.push({ id: null, lines: [line] });
            beat = Option.none();

            // A loop that cannot write its first line does not start.
            return yield* asLog(send);
          }

          const last = mine.at(-1);

          if (last !== undefined) {
            if (loopBody([...last.lines, line], beat).length > CAP) {
              mine.push({ id: null, lines: [line] });
            } else {
              last.lines.push(line);
            }

            return yield* sendOrSay;
          }

          const number = yield* asLog(ensure);
          yield* rest
            .call("POST", `repos/${repo}/issues/${number}/comments`, { body: commandBody(line, tag) })
            .pipe(Effect.mapError(failed));
          kept = null;
        }),
      beat: (_home, at) =>
        Effect.gen(function* () {
          if (mine.length === 0) {
            return;
          }

          beat = Option.some(at);
          yield* sendOrSay;
        }),
      lastBeat: () => Effect.map(reads, newestBeat),
    };

    return store;
  });

/** The store as a layer over `Log`. */
export const layer = (repo: string, pinned: Option.Option<number>, fresh: Duration.Duration) =>
  Layer.effect(Log, make(repo, pinned, fresh));
