import type { Sender } from "@kalfa/identity";
import { EntryId, type Ledger, Position, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array as Arrays, Effect, Equal, Option, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { author, gapRow, RoomPublication } from "./ExportRows.ts";
import { followWhole, type Picture } from "./Follow.ts";
import { capture, permits, Revoked } from "./FollowLedger.ts";
import { eventKey } from "./FollowSteps.ts";
import type { Read } from "./Read.ts";
import { launchOf } from "./RoomExport.ts";
import { stepDecision, type Rooms } from "./RoomFlow.ts";
import { JobQuery, type JobReply, type JobRow, type Membership } from "./RoutingLedger.ts";
import { authenticate, digest, evidence, failure, SendFailed, stamp } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";

type Id = typeof Process.Id.Type;
/** Jobs with news in one reply, so a busy room or a long history answers before the connection gives up. */
const jobsPerReply = 8;
/** Jobs asked in one reply that had nothing to tell. The rest take the next turn. */
const askedPerReply = 64;
const missing =
  "Some of this job's steps are missing from the project's record. Later steps are not shown.";
const { ended } = ProcessLedger.Event.guards;
const unavailable = (cause: unknown) =>
  Schema.is(SendFailed)(cause) ? cause : failure("unavailable", cause);

type Line = Omit<JobRow, "job">;
type Step = {
  to: { name: typeof Process.Name.Type; id: Id };
  key: EntryId;
  sender: Sender;
};
type Said = Details["view"]["events"][number];
type Details = Picture["all"] extends Map<unknown, infer D> ? D : never;
type Words = Pick<JobRow, "text" | "result" | "question">;

/** An event in the program's own words when it declares room text, and else by its name. */
function wordsOf({ source }: Details, { event, metadata }: Said): Words | undefined {
  if (ended(event)) return { text: "ended (" + event.reason._tag + ")" };
  const { name, data } = event;
  if (Program.binding(source.program).declaration?.events[name] !== RoomPublication)
    return { text: name };
  const { guards } = RoomPublication;
  const said = Schema.decodeUnknownSync(RoomPublication, strict)(data);
  // The room already shows that post.
  if (guards.line(said)) return;
  if (guards.step(said)) return { text: said.text, result: said.result };
  if (guards.question(said)) return { text: said.text, question: true };
  if (guards.notice(said)) return { text: said.text };
  // The words of an answer are a person's, not the step's.
  const chain = Option.getOrThrow(stamp(metadata.identity));
  return { text: author(chain.senders[0]) + ": " + said.text };
}

/** The changes of one released picture, in their saved order. A route is not said again: the step it reaches says so. */
const linesOf = Effect.fnUntraced(function* (picture: Picture) {
  const target = picture.steps[0]!.id;
  const lines: Line[] = [];
  const events = new Map<string, { position: number; words: Words | undefined }>();
  for (const details of picture.all.values())
    for (const said of details.view.events)
      events.set(yield* eventKey(said.source, said.turn, said.index), {
        position: said.position,
        words: wordsOf(details, said),
      });
  for (const change of picture.changes) {
    if (change._tag === "route") continue;
    // A step stopped with its job says nothing. The job's own ending is the last word.
    if (change._tag === "event" && change.source !== target && ended(change.event))
      if (change.event.reason._tag === "shutdown") continue;
    const { source: id, occurrence } = change;
    const { source, taken } = picture.all.get(id)!;
    const { position, words } =
      change._tag === "event"
        ? events.get(occurrence)!
        : {
            position: Math.min(...Array.from(taken.values(), (input) => input.position)),
            words: { text: "running" },
          };
    if (!words) continue;
    const { arrivedAt: at } = [...source.journal, ...source.facts].find(
      (row) => row.position === position,
    )!;
    lines.push({
      source: id,
      occurrence,
      position: Position.make(position),
      at,
      ...words,
      text: (id === target ? "" : source.label + ": ") + words.text,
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
  /** The line for a job that waits for a missing version. The export's own check says who may read it. */
  const gapOf = Effect.fnUntraced(function* (step: Step, read: Read) {
    const door = yield* SendDoor;
    const { name, id } = step.to;
    let allowed = false;
    const found = yield* ledger
      .transaction((tx) =>
        Result.try({
          try: () => {
            allowed = false;
            const start = Result.getOrThrow(ProcessLedger.registration(tx, name, id)).original;
            if (!start) throw failure("unavailable");
            if (executable?.(start)) return;
            const gate = Result.getOrThrow(authenticate(tx, door, computer, senders));
            const { message } = evidence(tx, Option.getOrThrow(tx.get("os/sends", step.key)));
            const { gaps, sources } = capture(
              tx,
              gate,
              senders,
              { ...computer, readers: read.readers },
              name,
              id,
              (start) => executable?.(start, { waiting: true }),
              undefined,
              undefined,
              launchOf(message).launched,
              () => (allowed = true),
            );
            // One line for the job under its own name, whichever step lacks its version.
            return gaps.length ? (sources[0] ?? gaps[0]) : "later";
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
    return yield* gapRow(found.success, step.sender, read).pipe(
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
          step: (tx: Transaction) => Result.Result<A, SendFailed>,
        ) => Effect.Effect<A, SendFailed, SendDoor>;
        /** Reads the room's whole history, so it is asked only when a row depends on it. */
        readonly membership: (
          read: Read,
        ) => Effect.Effect<{ state: Membership }, SendFailed, SendDoor>;
      },
    ): Effect.fn.Return<JobReply, SendFailed, SendDoor> {
      const query = yield* Schema.decodeUnknownEffect(
        JobQuery,
        strict,
      )(input).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const { read, history } = query;
      const started = yield* room.proven(read, (tx) =>
        Result.try({
          try: () =>
            Result.getOrThrow(rows(tx, "os/steps")).flatMap((row) => {
              const { to, result, senders } = stepDecision(row);
              if (to.room !== read.room || to.computer !== read.computer) return [];
              if (result._tag !== "started") return [];
              const starter = readersOf([senders[0]])[0];
              const mine = Equal.equals(starter, read.readers[0]);
              const { id: key, position } = row;
              return [{ to: result.to, key, sender: senders[0], starter, mine, position }];
            }),
          catch: unavailable,
        }),
      );
      // New jobs first, since there is an end to them. Then the jobs that had to wait for the last reply, so a busy
      // job never holds back the others.
      const places = new Map(query.after?.jobs.map((job) => [job.target, job.after]));
      const steps = new Map(started.map((step) => [step.to.id, step]));
      const turns = [
        ...started.map((step) => step.to.id).filter((target) => !places.has(target)),
        ...places.keys(),
      ];
      let through = query.after?.through ?? Position.make(0);
      let told = 0;
      let asked = 0;
      const found: { row: JobRow; mine: boolean }[] = [];
      const jobs: { target: Id; after?: Program.DeliveryId }[] = [];
      const waiting: typeof jobs = [];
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
        const { starter, mine } = step;
        const show = (label: string, lines: readonly Line[]) => {
          for (const line of lines)
            found.push({
              row: { ...line, job: { id: target, name: label, starter: starter.id } },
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
      }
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
        after: { through, jobs: [...waiting, ...jobs] },
        // Only shown jobs count. What is left could be hidden.
        more: told === jobsPerReply,
      };
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
}
