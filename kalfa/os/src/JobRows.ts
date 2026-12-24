import type { Sender } from "@kalfa/identity";
import { EntryId, type Ledger, Position, type Prefix, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array as Arrays, Effect, Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { type RoomLines, roomLines } from "./Disconnect.ts";
import { gapRow, logBroken, tellStep, type Told } from "./ExportRows.ts";
import { followWhole, type Picture } from "./Follow.ts";
import { capture, permission, permits, Revoked } from "./FollowLedger.ts";
import { eventKey } from "./FollowSteps.ts";
import type { Read } from "./Read.ts";
import { launchOf } from "./RoomExport.ts";
import { stepDecision, type Rooms } from "./RoomFlow.ts";
import { JobQuery, type JobReply, type JobRow, type Membership } from "./RoutingLedger.ts";
import { authenticate, digest, evidence, failure, SendFailed } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";
import { typedLines } from "./TypedLines.ts";
import { waitingOf } from "./Versions.ts";

type Id = typeof Process.Id.Type;
/** Jobs with news in one reply, so a busy room or a long history answers before the connection gives up. */
const jobsPerReply = 8;
/** Jobs asked in one reply that had nothing to tell. The rest take the next turn. */
const askedPerReply = 64;
const missing =
  "Some of this job's steps are missing from the project's record. Later steps are not shown.";
/** Said of a job that is held for a process it was given. It names no process, since one of another room may be none of the reader's business. */
const lacking = {
  version:
    "This job waits: a process it was given has a program version that is not installed now. It goes on when that version is back, or stop it.",
  other:
    "This job waits: a process it was given is held. It goes on when that process does, or stop it.",
};
const unavailable = (cause: unknown) =>
  Schema.is(SendFailed)(cause) ? cause : failure("unavailable", cause);

type Line = Omit<JobRow, "job">;
type To = typeof ProcessLedger.Addressed.fields.to.Type;
type Step = {
  to: { name: typeof Process.Name.Type; id: Id };
  key: EntryId;
  sender: Sender;
};
/** The changes of one released picture, in their saved order. A quiet event has no line. A route is not said again: the step it reaches says so. */
const linesOf = Effect.fnUntraced(function* (picture: Picture) {
  const lines: Line[] = [];
  const told = new Map<string, { step?: string; item: Told }>();
  for (const [id, details] of picture.all) {
    const { point, label } = details.source;
    for (const item of yield* tellStep(details))
      told.set(item.turn ? yield* eventKey(id, item.turn, item.index) : id, {
        ...(point.owner ? { step: label } : {}),
        item,
      });
  }
  for (const change of picture.changes) {
    if (change._tag === "route") continue;
    const { source, occurrence } = change;
    const found = told.get(change._tag === "event" ? occurrence : source);
    if (!found) continue;
    const { step, item } = found;
    const { said, by } = item;
    // The room already shows the post that a line repeats.
    if (said._tag === "line") continue;
    yield* logBroken(item);
    lines.push({
      source,
      occurrence,
      position: Position.make(item.position),
      at: item.savedAt,
      ...(said._tag === "step"
        ? { ...(step ? { step } : {}), result: said.result, text: said.text }
        : { text: [step, by, said.text].filter((part) => part !== undefined).join(": ") }),
      ...(said._tag === "question" ? { question: true } : {}),
    });
  }
  return lines;
});

/** The jobs one reader may see in one room, each followed from its first step. */
export function jobRows(
  ledger: Ledger["Service"],
  computer: Parameters<typeof followWhole>[2],
  senders: Arrays.NonEmptyReadonlyArray<Sender>,
  root: Id,
  executable: Rooms["executable"] | undefined,
) {
  const follow = followWhole(linesOf, ledger, computer, senders, root, executable);
  /** What the start itself says of a job whose own records say nothing. */
  const launchedAs = Effect.fnUntraced(function* (step: Step, read: Read) {
    const door = yield* SendDoor;
    const found = yield* ledger
      .transaction((tx) =>
        Result.try({
          try: () => {
            const gate = Result.getOrThrow(authenticate(tx, door, computer, senders));
            const { message } = evidence(tx, Option.getOrThrow(tx.get("os/sends", step.key)));
            const { launched, selected } = launchOf(message);
            return {
              allowed: permits(launched.rooms, tx, gate, senders, {
                ...computer,
                readers: read.readers,
              }),
              program: selected.source.registration.split("/").at(-1)!,
            };
          },
          catch: unavailable,
        }),
      )
      .pipe(Effect.mapError(unavailable));
    return Result.getOrUndefined(found);
  });
  /**
   * The lines this reader may read, up to the first that cannot be decided now, and how far that is. The next request goes on from there. A line
   * that names a job they may not see is left out, as if it were not there.
   */
  const decide = Effect.fnUntraced(function* (
    { lines, through }: RoomLines,
    steps: ReadonlyMap<Id, Step>,
    read: Read,
  ) {
    const asked = new Map<Id, boolean | undefined>();
    const shown: RoomLines["lines"][number][] = [];
    for (const line of lines.toSorted((a, b) => a.position - b.position)) {
      const own = line.own && Equal.equals(line.starter, read.readers[0]);
      const ends = own ? [] : line.ends;
      for (const { id } of ends) {
        const step = steps.get(id);
        if (!asked.has(id)) asked.set(id, !!step && (yield* launchedAs(step, read))?.allowed);
      }
      const answers = ends.map(({ id }) => asked.get(id));
      if (answers.includes(false)) continue;
      if (answers.includes(undefined))
        return {
          shown: shown.filter((s) => s.position < line.position),
          through: line.position - 1,
        };
      shown.push(line);
    }
    return { shown, through };
  });
  /** The line for a job that waits for a missing version, its own or that of a process it was given. The export's own check says who may read it. */
  const gapOf = Effect.fnUntraced(function* (step: Step, read: Read) {
    const door = yield* SendDoor;
    const { name, id } = step.to;
    let allowed = false;
    const found = yield* ledger
      .transaction((tx) =>
        Result.try({
          try: () => {
            allowed = false;
            const history = Result.getOrThrow(ProcessLedger.registration(tx, name, id));
            const start = history.original && history.effective(history.original);
            if (!start) throw failure("unavailable");
            if (executable?.(start)) return;
            const gate = Result.getOrThrow(authenticate(tx, door, computer, senders));
            const { message } = evidence(tx, Option.getOrThrow(tx.get("os/sends", step.key)));
            const { gaps, sources } = capture(
              permission(tx, gate, senders, { ...computer, readers: read.readers }),
              name,
              id,
              executable && waitingOf(executable),
              undefined,
              undefined,
              launchOf(message).launched,
              () => (allowed = true),
            );
            // One line for the job under its own name, whichever step lacks its version.
            const [own = gaps[0]!] = sources;
            if (gaps.length) return { gap: own };
            const why = history.released ? undefined : executable?.lacksHelper(id);
            return why ? { gap: own, text: lacking[why] } : "later";
          },
          catch: (cause) =>
            cause instanceof Revoked ? failure("denied", cause) : unavailable(cause),
        }),
      )
      .pipe(Effect.mapError(unavailable));
    if (Result.isFailure(found)) {
      if (found.failure.reason === "denied") return "hidden";
      return allowed ? "later" : "unsure";
    }
    if (!found.success || found.success === "later") return found.success;
    const { gap, text } = found.success;
    return yield* gapRow(gap, step.sender, read, text).pipe(
      Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
      Effect.orElseSucceed(() => "later" as const),
    );
  });
  const joinedAt = (read: Read, state: Membership) =>
    state._tag !== "joined"
      ? Effect.succeed(undefined)
      : ledger
          .transaction((tx) =>
            Result.try({
              try: () => Option.getOrThrow(tx.get("os/rooms/" + read.room, state.join)).position,
              catch: unavailable,
            }),
          )
          .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
  return Effect.fn("os.jobs.follow")(
    function* (
      input: JobQuery,
      room: {
        /** Proves the opened room again, then reads. A changed read fails here. */
        readonly proven: <A>(
          read: Read,
          step: (tx: Transaction, prefix?: Prefix) => Result.Result<A, SendFailed>,
        ) => Effect.Effect<A, SendFailed, SendDoor>;
        /** Asked only when a row depends on it. */
        readonly membership: (
          read: Read,
        ) => Effect.Effect<{ state: Membership }, SendFailed, SendDoor>;
      },
    ): Effect.fn.Return<JobReply, SendFailed, SendDoor> {
      const query = yield* Schema.decodeUnknownEffect(
        JobQuery,
        strict,
      )(input).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const { read, history, open } = query;
      const waits = new Set(open);
      const places = new Map(query.after?.jobs.map((job) => [job.target, job.after]));
      // One read of the jobs and of what the room says, so no line names a job that is not here.
      const { flows, started, refused, said } = yield* room.proven(read, (tx, prefix) =>
        Result.try({
          try: () => {
            const flows = new Map<Id, To>();
            const refused: NonNullable<JobReply["refused"]>[number][] = [];
            const started = Result.getOrThrow(rows(tx, "os/steps")).flatMap((row) => {
              const { to, result, senders } = stepDecision(row);
              if (to.room !== read.room || to.computer !== read.computer) return [];
              flows.set(to.id, to);
              const starter = readersOf([senders[0]])[0];
              const mine = Equal.equals(starter, read.readers[0]);
              const { id: key, position } = row;
              if (result._tag !== "started") {
                if (mine && waits.has(key)) refused.push({ send: key, reason: result.reason });
                return [];
              }
              return [{ to: result.to, key, sender: senders[0], starter, mine, position }];
            });
            // Records that cannot be read now say nothing, and are asked again from the same place.
            const said = [...flows].map(([target, flow]) => {
              const after = Number(places.get(target) ?? 0);
              const lines = Result.try(() => roomLines(tx, computer, flow, after, prefix));
              return { target, lines: Result.getOrUndefined(lines) };
            });
            return { flows, started, refused, said };
          },
          catch: unavailable,
        }),
      );
      // New jobs first, since there is an end to them. Then the jobs that had to wait for the last reply, so a busy
      // job never holds back the others.
      const steps = new Map(started.map((step) => [step.to.id, step]));
      const turns = [
        ...started.map((step) => step.to.id).filter((target) => !places.has(target)),
        ...[...places.keys()].filter((target) => target !== root && !flows.has(target)),
      ];
      let through = query.after?.through ?? Position.make(0);
      let told = 0;
      let asked = 0;
      const silent: EntryId[] = [];
      const found: { row: JobRow; mine: boolean }[] = [];
      const jobs: { target: Id; after?: Program.DeliveryId }[] = [];
      const waiting: typeof jobs = [];
      // The room's own lines. Its flow has a place of its own beside the jobs: how far the project's order was read for it.
      for (const { target, lines } of said) {
        const after = places.get(target);
        const seen = lines && (yield* decide(lines, steps, read));
        for (const { starter, name, ends: _, own: _own, ...line } of seen?.shown ?? [])
          found.push({
            row: { ...line, source: target, job: { id: target, name, starter: starter.id } },
            mine: Equal.equals(starter, read.readers[0]),
          });
        const next = seen ? Program.DeliveryId.make(String(seen.through)) : after;
        if (next) jobs.push({ target, after: next });
      }
      for (const target of turns) {
        const isNew = !places.has(target);
        const after = places.get(target);
        // Before anything is looked up. A place with no job behind it must wait like any other.
        if (told === jobsPerReply || (!isNew && asked === askedPerReply)) {
          if (!isNew) waiting.push({ target, ...(after ? { after } : {}) });
          continue;
        }
        const step = steps.get(target);
        if (!step || (isNew && step.position <= through)) continue;
        const { name } = step.to;
        const { position } = step;
        const { starter, mine, key: send } = step;
        const nothing = () => {
          if (mine && waits.has(send)) silent.push(send);
        };
        const show = (label: string, lines: readonly Line[]) => {
          for (const line of lines)
            found.push({
              row: {
                ...line,
                job: {
                  id: target,
                  name: label,
                  starter: starter.id,
                  ...(open && mine ? { send } : {}),
                },
              },
              mine,
            });
        };
        // Asked only when the job's own records settle nothing, so it never overrules a refusal. A saved place is
        // proof enough: the follow checks that the access behind it still holds.
        const known = Effect.suspend(() =>
          after
            ? Effect.succeed(true)
            : Effect.map(launchedAs(step, read), (job) => !!job?.allowed),
        );
        const gap = yield* gapOf(step, read);
        if (gap === "hidden" && !after) continue;
        if (gap === "unsure" && !(yield* known)) continue;
        if (gap === "later" || (gap === "unsure" && !after) || typeof gap === "object") {
          if (isNew) through = position;
          // Asked again each time, since the version can come back. The line keeps one id, so it prints once.
          jobs.push({ target, ...(after ? { after } : {}) });
          if (typeof gap !== "object") continue;
          const { at, text } = gap.row;
          const line = { source: target, occurrence: "version", at, text };
          show(gap.row.author, [{ ...line, position: Position.make(gap.position) }]);
          continue;
        }
        const id = Program.DeliveryId.make(yield* digest(["job", query.follow, target]));
        const seen = yield* follow(
          after ? { _tag: "next", id, target, after } : { _tag: "open", id, target, name },
        );
        // Nothing may tell a hidden job from none.
        if (seen._tag === "hidden" || (seen._tag === "unsure" && !(yield* known))) continue;
        if (isNew) through = position;
        if (seen._tag !== "seen") {
          asked++;
          if (seen._tag === "quiet") nothing();
          jobs.push({ target, ...(after ? { after } : {}) });
          continue;
        }
        told++;
        const { reply, end } = seen;
        const lines = [...seen.lines];
        let label: string;
        if (reply._tag === "ended") {
          // Lost access says nothing. The rows only stop.
          if (reply.reason !== "history" || !end) continue;
          // The saved name, or the program's for a job with none. The follow's own label is gone with its picture.
          label = name.startsWith("steps/")
            ? Schema.decodeUnknownSync(Schema.StringFromHex)(name.split("/").at(-1))
            : name.startsWith("unnamed/")
              ? ((yield* launchedAs(step, read))?.program ?? name)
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
          if (reply._tag !== "finished") jobs.push({ target, after: reply.through });
        }
        show(label, lines);
        if (!lines.length) nothing();
      }
      // Last, so that a line whose answer is in this reply is in it too. A line is saved before anything its job says about it.
      const typed = yield* typedLines({
        after: query.after,
        read,
        root,
        computer,
        senders,
        door: yield* SendDoor,
        executable,
        proven: (step) => room.proven(read, step),
      });
      for (const row of typed.rows) found.push({ row, mine: true });
      // Only another person's live rows wait for a join. It is read after them, so no line said since a join is lost.
      const joined =
        history || found.every(({ mine }) => mine)
          ? undefined
          : yield* joinedAt(read, (yield* room.membership(read)).state);
      const shown = found.flatMap(({ row, mine }) =>
        history || mine || (joined !== undefined && row.position >= joined) ? [row] : [],
      );
      return {
        rows: shown.sort((a, b) => a.position - b.position),
        after: { through, jobs: [...waiting, ...jobs, ...typed.place] },
        // Only shown jobs count. What is left could be hidden.
        more: told === jobsPerReply,
        ...(open ? { refused, started: silent } : {}),
      };
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
}
