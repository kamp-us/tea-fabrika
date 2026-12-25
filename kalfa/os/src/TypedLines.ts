/**
 * What one person typed to the jobs of a room. A typed line is its sender's alone, so each one passes the checks that My requests makes, and
 * nobody else can tell that it was typed.
 */
import { Position, type Prefix, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Effect, Option, Result, Schema } from "effect";

import { author } from "./ConnectionWords.ts";
import { permission } from "./FollowLedger.ts";
import { kept } from "./Kept.ts";
import { enter, inJob, isStepOf, join } from "./Requests.ts";
import type { Rooms } from "./RoomFlow.ts";
import type { JobQuery, JobRow } from "./RoutingLedger.ts";
import { canonical, permitted, readSaved, type SendFailed, verify } from "./Send.ts";
import type { SendDoor } from "./Tree.ts";
import { rows } from "./TreeLedger.ts";
import { projectOf } from "./Writers.ts";

type Id = typeof Process.Id.Type;
type Chain = Parameters<typeof enter>[2];
type Line = { readonly key: Parameters<Transaction["get"]>[1]; readonly position: number };
/** The place of the lines in what a prompt was told. No job and no flow has the project's own root process for a target. */
type Entry = { readonly target: Id; readonly after?: Program.DeliveryId };

const sends = "os/sends";
const placed = (position: number) => Program.DeliveryId.make(String(position));
/** What a typed line's row is called, before the key of its send. */
export const typed = "typed:";
/** The accepted lines that somebody typed to a job, by who typed them and the job's room. */
const lines = kept(() => new Map<string, Line[]>());
const keyFor = (reader: Parameters<typeof permitted>[2], room: string) => canonical([reader, room]);
const linesOf = (
  tx: Transaction,
  prefix: Prefix | undefined,
  reader: Parameters<typeof permitted>[2],
  room: string,
) =>
  lines(tx, prefix, "", [sends], (state, next) => {
    for (const row of next(sends)) {
      const saved = Result.try(() => readSaved(row.body));
      // A saved row never changes, so one that is damaged stays so. It is nobody's line, and holds back no other.
      if (Result.isFailure(saved)) continue;
      const { requester, to, source, post, decision } = saved.success;
      if (decision._tag !== "accepted" || source === undefined || post !== undefined) continue;
      if (to.room === undefined || to.name.startsWith("rooms/")) continue;
      const key = keyFor(requester, to.room);
      const own = state.get(key) ?? [];
      own.push({ key: row.id, position: decision.position });
      state.set(key, own);
    }
  }).get(keyFor(reader, room)) ?? [];

const loaded = Schema.decodeUnknownOption(
  Schema.Struct({ registration: Schema.Literal("/bin/runner"), version: Schema.String }),
);
/**
 * Where the build that runs now first opened this project, with no other build after it. Each opening saves its build before it takes a line. The
 * start file saves one of its own under the same name, stamped as the project, which is no second opening.
 */
const updated = (tx: Transaction) => {
  let version: string | undefined;
  let at = Infinity;
  for (const row of Result.getOrThrow(rows(tx, "os/code"))) {
    if (row.type !== "code.loaded" || Option.isSome(projectOf(row.metadata))) continue;
    const build = Option.getOrUndefined(loaded(row.body));
    if (!build || build.version === version) continue;
    version = build.version;
    at = row.position;
  }
  return at;
};
/** How far a prompt was told. An entry that this build did not write says nothing, like one that an older build left out. */
const placeIn = (entry: Entry | undefined) => {
  const place = /^(?:0|[1-9]\d*)$/u.test(entry?.after ?? "") ? Number(entry?.after) : undefined;
  return Number.isSafeInteger(place) ? place : undefined;
};

/**
 * The reader's own lines after the place they were told, and the new place: that of their own newest line that was told, or 0. It never holds
 * another number. Read this after the jobs, so that a reply which holds an answer holds its line too.
 */
export const typedLines = Effect.fnUntraced(function* (input: {
  readonly after: JobQuery["after"];
  readonly read: JobQuery["read"];
  readonly root: Id;
  readonly computer: Parameters<typeof enter>[1];
  readonly senders: Chain;
  readonly door: SendDoor["Service"];
  readonly executable: Rooms["executable"] | undefined;
  readonly proven: <A>(
    step: (tx: Transaction, prefix?: Prefix) => Result.Result<A, SendFailed>,
  ) => Effect.Effect<A, SendFailed, SendDoor>;
}) {
  const { after, read, root, computer, senders, door, executable, proven } = input;
  const entry = after?.jobs.find(({ target }) => target === root);
  const place = after ? placeIn(entry) : 0;
  const found = yield* proven((tx, prefix) =>
    Result.succeed(
      Result.try(() => {
        const { gate, readers } = enter(tx, computer, senders, door, read);
        const own = linesOf(tx, prefix, readers[0], read.room);
        // The build that wrote an old place showed no typed line, so only what this build took is news.
        const from = place ?? updated(tx);
        const reader = permission(tx, gate, senders, { ...computer, readers });
        const jobs = new Map<Id, boolean>();
        /**
         * Whether this reader is known to be allowed the job, by its own records. What fails after that hides no line that they typed to it: a step
         * whose version is gone, or a hole in what the job said.
         */
        const shows = (job: Parameters<typeof inJob>[1]) => {
          let known = false;
          const allowed = () => {
            known = true;
          };
          const scope = { read, computer, executable, reader: () => reader, allowed };
          const seen = Result.try(() => inJob(tx, job, scope, () => "open" as const));
          // Nothing may tell a hidden job from none, or from one whose own records are damaged.
          return known && (Result.isFailure(seen) || seen.success !== "hidden");
        };
        const found = [];
        for (const line of own.filter(({ position }) => position > from)) {
          // What fails here is in rows that never change: a failed read ends the whole request. So the line is left out for good, alone.
          const next = Result.try(() => {
            const row = Option.getOrThrow(tx.get(sends, line.key));
            const joined = join(tx, row, computer, read.room);
            if (!joined?.target || !permitted(tx, joined.record, readers[0])) return;
            const job = joined.target;
            if (isStepOf(tx, job)) return;
            const { id } = job;
            if (!jobs.has(id)) jobs.set(id, shows(job));
            if (!jobs.get(id)) return;
            const { record, senders: by } = joined;
            return { ...line, row, record, by, starter: readers[0].id };
          });
          if (Result.isSuccess(next) && next.success) found.push(next.success);
        }
        return { found, told: own.findLast(({ position }) => position <= from)?.position ?? 0 };
      }),
    ),
  );
  // With no answer now, the next request goes on from the same place.
  if (Result.isFailure(found))
    return { rows: [], place: entry ? [entry] : after ? [] : [{ target: root, after: placed(0) }] };
  let { told } = found.success;
  const shown: JobRow[] = [];
  for (const { key, position, row, record, by, starter } of found.success.found) {
    const saved = yield* Effect.option(verify(record));
    // The text or the sender is not the one that was saved with it. That lasts too.
    if (Option.isNone(saved)) continue;
    told = position;
    shown.push({
      source: root,
      occurrence: typed + key,
      position: Position.make(position),
      at: row.arrivedAt,
      text: saved.value.source!,
      job: { id: root, name: author(by), starter },
    });
  }
  return { rows: shown, place: [{ target: root, after: placed(told) }] };
});
