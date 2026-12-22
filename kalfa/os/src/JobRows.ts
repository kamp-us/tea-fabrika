import type { Sender } from "@kalfa/identity";
import { EntryId, type Ledger, Position } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array as Arrays, Effect, Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { followWhole } from "./Follow.ts";
import { eventKey } from "./FollowSteps.ts";
import { Read } from "./Read.ts";
import { stepDecision, type Rooms } from "./RoomFlow.ts";
import type { Membership } from "./RoutingLedger.ts";
import { digest, failure, SendFailed } from "./Send.ts";
import type { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
/** One line about a job. The project decides who may see it and writes its text. */
const JobRow = Schema.Struct({
  source: Process.Id,
  occurrence: Schema.NonEmptyString,
  position: Position,
  at: Schema.Int,
  job: Schema.Struct({
    id: Process.Id,
    name: Schema.NonEmptyString,
    starter: Schema.NonEmptyString,
  }),
  text: Schema.NonEmptyString,
});
export type JobRow = typeof JobRow.Type;
/** How far a prompt has read. It names only jobs this reader was shown, and is checked again on every request. */
const Place = Schema.Struct({
  through: Position,
  jobs: Schema.Array(
    Schema.Struct({ target: Process.Id, after: Schema.optionalKey(Program.DeliveryId) }),
  ),
});
export const JobQuery = Schema.Struct({
  read: Read,
  follow: Program.DeliveryId,
  after: Schema.optionalKey(Place),
  history: Schema.optionalKey(Schema.Literal(true)),
});
export type JobQuery = typeof JobQuery.Type;
export const JobReply = Schema.Struct({
  rows: Schema.Array(JobRow),
  after: Place,
  more: Schema.Boolean,
});
export type JobReply = typeof JobReply.Type;

/** Jobs with news in one reply, so a busy room or a long history answers before the connection gives up. */
const jobsPerReply = 8;
const missing =
  "Some of this job's steps are missing from the project's record. Later steps are not shown.";
const { ended } = ProcessLedger.Event.guards;
const unavailable = (cause: unknown) =>
  Schema.is(SendFailed)(cause) ? cause : failure("unavailable", cause);

type Seen = Effect.Success<ReturnType<ReturnType<typeof followWhole>>>;
type Picture = NonNullable<Extract<Seen, { _tag: "seen" }>["picture"]>;
type Line = Pick<JobRow, "source" | "occurrence" | "position" | "at" | "text">;

/** The changes of one released picture, in their saved order. A route is not said again: the step it reaches says so. */
const linesOf = Effect.fnUntraced(function* (picture: Picture, target: Id) {
  const lines: Line[] = [];
  const events = new Map<string, { position: number; text: string }>();
  for (const { view } of picture.all.values())
    for (const { source, turn, index, position, event } of view.events)
      events.set(yield* eventKey(source, turn, index), {
        position,
        text: ended(event) ? "ended (" + event.reason._tag + ")" : event.name,
      });
  for (const change of picture.changes) {
    if (change._tag === "route") continue;
    // A step stopped with its job says nothing. The job's own ending is the last word.
    if (change._tag === "event" && change.source !== target && ended(change.event))
      if (change.event.reason._tag === "shutdown") continue;
    const { source: id, occurrence } = change;
    const { source, taken } = picture.all.get(id)!;
    const { position, text } =
      change._tag === "event"
        ? events.get(occurrence)!
        : {
            position: Math.min(...Array.from(taken.values(), (input) => input.position)),
            text: "running",
          };
    const { arrivedAt: at } = [...source.journal, ...source.facts].find(
      (row) => row.position === position,
    )!;
    lines.push({
      source: id,
      occurrence,
      position: Position.make(position),
      at,
      text: (id === target ? "" : source.label + ": ") + text,
    });
  }
  return lines;
});

/** The jobs one reader may see in one room, each followed from its first step. */
export function jobRows(
  ledger: Ledger["Service"],
  computer: Parameters<typeof followWhole>[1],
  senders: Arrays.NonEmptyReadonlyArray<Sender>,
  root: Id,
  executable: Rooms["executable"] | undefined,
) {
  const follow = followWhole(ledger, computer, senders, root, executable);
  const programOf = (name: typeof Process.Name.Type, id: Id) =>
    ledger
      .transaction((tx) => tx.get(ProcessLedger.streamOf(name), EntryId.make("starting:" + id)))
      .pipe(
        Effect.mapError(unavailable),
        Effect.map((row) => {
          const { program } = Schema.decodeUnknownSync(Schema.Struct({ program: Schema.String }))(
            Option.getOrThrow(row).body,
          );
          return program.split("/").at(-1)!;
        }),
      );
  return Effect.fn("os.jobs.follow")(
    function* (
      input: JobQuery,
      // It also proves the opened room again. A changed read fails here.
      membership: (read: Read) => Effect.Effect<{ state: Membership }, SendFailed, SendDoor>,
    ): Effect.fn.Return<JobReply, SendFailed, SendDoor> {
      const query = yield* Schema.decodeUnknownEffect(
        JobQuery,
        strict,
      )(input).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const { read, history } = query;
      const { state } = yield* membership(read);
      const { started, joined } = yield* ledger
        .transaction((tx) =>
          Result.try({
            try: () => ({
              joined:
                state._tag === "joined"
                  ? Option.getOrThrow(tx.get("os/rooms/" + read.room, state.join)).position
                  : undefined,
              started: Result.getOrThrow(rows(tx, "os/steps")).flatMap((row) => {
                const { to, result, senders } = stepDecision(row);
                return to.room === read.room &&
                  to.computer === read.computer &&
                  result._tag === "started"
                  ? [{ to: result.to, starter: readersOf(senders)[0], position: row.position }]
                  : [];
              }),
            }),
            catch: unavailable,
          }),
        )
        .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      // New jobs first, since there is an end to them. Then the jobs that had to wait for the last reply, so a busy
      // job never holds back the others.
      const known = new Map(query.after?.jobs.map((job) => [job.target, job.after]));
      const turn = new Map([...known.keys()].map((target, i) => [target, i]));
      started.sort((a, b) => (turn.get(a.to.id) ?? -1) - (turn.get(b.to.id) ?? -1));
      let through = query.after?.through ?? Position.make(0);
      let told = 0;
      const found: JobRow[] = [];
      const jobs: { target: Id; after?: Program.DeliveryId }[] = [];
      const waiting: typeof jobs = [];
      for (const { to, starter, position } of started) {
        const { id: target, name } = to;
        const isNew = !known.has(target);
        const after = known.get(target);
        if (isNew && position <= through) continue;
        if (told === jobsPerReply) {
          if (!isNew) waiting.push({ target, ...(after ? { after } : {}) });
          continue;
        }
        const id = Program.DeliveryId.make(yield* digest(["job", query.follow, target]));
        const answer = yield* Effect.result(
          follow(after ? { _tag: "next", id, target, after } : { _tag: "open", id, target, name }),
        );
        if (Result.isFailure(answer)) {
          // Nothing may tell a hidden job from one that cannot be read, or from none. A saved
          // boundary under this reader is the only proof that the job was shown before.
          if (after && answer.failure.reason === "unavailable") jobs.push({ target, after });
          continue;
        }
        if (isNew) through = position;
        const seen = answer.success;
        if (seen._tag !== "seen") {
          jobs.push({ target, ...(after ? { after } : {}) });
          continue;
        }
        told++;
        const { reply, picture, end } = seen;
        const lines: Line[] = [];
        let label: string;
        if (reply._tag === "ended") {
          // Lost access says nothing. The rows only stop.
          if (reply.reason !== "history" || !end) continue;
          // The saved name, or the program's for a job with none. The follow's own label is gone with its picture.
          label = name.startsWith("steps/")
            ? Schema.decodeUnknownSync(Schema.StringFromHex)(name.split("/").at(-1))
            : name.startsWith("unnamed/")
              ? yield* programOf(name, target)
              : name;
          lines.push({
            source: target,
            occurrence: "missing",
            position: end.position,
            at: end.arrivedAt,
            text: missing,
          });
        } else {
          label = reply.steps[0]!.name;
          if (picture && reply.changes.length) lines.push(...(yield* linesOf(picture, target)));
          if (reply._tag !== "finished") jobs.push({ target, after: reply.through });
        }
        const mine = Equal.equals(starter, read.readers[0]);
        for (const line of lines) {
          if (!history && !mine && (joined === undefined || line.position < joined)) continue;
          found.push({ ...line, job: { id: target, name: label, starter: starter.id } });
        }
      }
      return {
        rows: found.sort((a, b) => a.position - b.position),
        after: { through, jobs: [...waiting, ...jobs] },
        // Only shown jobs count. What is left could be hidden.
        more: told === jobsPerReply,
      };
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
}
