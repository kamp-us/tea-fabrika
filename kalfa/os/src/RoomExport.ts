import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePath from "@effect/platform-node/NodePath";
import { roomAt, type RoomDoor } from "@kalfa/kernel";
import type { Prefix, Transaction } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, FileSystem, Layer, Option, Path, Result, Schema } from "effect";

import { readersOf } from "./Access.ts";
import { formatHistory, gapRow, jobRows, postRows, privateReplies } from "./ExportRows.ts";
import { capture, type Gap, Revoked, type Source } from "./FollowLedger.ts";
import { roomName } from "./Pause.ts";
import type { Content } from "./PostContent.ts";
import { projectRoom, records, unavailable } from "./PostLedger.ts";
import { Input } from "./programs/Flow.ts";
import type { Read } from "./Read.ts";
import { stepDecision, type Rooms } from "./RoomFlow.ts";
import type { ExportChoice, ExportFile, Owner, PostAttempt } from "./RoutingLedger.ts";
import { Choice } from "./ScriptRunner.ts";
import { Decision, evidence, failure, type SendFailed, verify } from "./Send.ts";
import { ownSends, sendRows, type Sends } from "./SendExport.ts";
import type { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";

type Gate = RoomDoor["Service"];
type Host = {
  check: <A>(
    f: (tx: Transaction, gate: Gate, prefix?: Prefix) => Result.Result<A, SendFailed>,
  ) => Effect.Effect<A, SendFailed, SendDoor>;
  verify: (tx: Transaction, read: Read) => Result.Result<void, SendFailed>;
  origin: Owner;
  place: Read["computer"];
  senders: PostAttempt["senders"];
  rooms: Rooms | undefined;
  content: Content;
};
type Job = {
  sources: Source[];
  gaps: Gap[];
  points: ReturnType<typeof capture>["points"];
  step: ReturnType<typeof stepDecision>;
  record: ReturnType<typeof evidence>;
};
const Selected = Schema.Struct({
  registration: Schema.String,
  room: Schema.String,
  choice: Schema.optionalKey(Choice),
});
/** What the room saved when it started a job: its program, and every folder that a reader of a gap needs. */
export function launchOf(message: Schema.Json | undefined) {
  const launch = Schema.decodeUnknownSync(Input.cases.start, strict)(message);
  const selected = launch.start.program;
  const choices = () => launch.selections.map((item) => Schema.decodeUnknownSync(Selected)(item));
  return {
    launch,
    selected,
    choices,
    launched: {
      rooms: [
        selected.source.room,
        ...launch.selections.flatMap(({ room }) => (typeof room === "string" ? [room] : [])),
      ],
      choice: () => choices().find((s) => s.registration === selected.source.registration)?.choice,
    },
  };
}
type Head = ReturnType<Transaction["head"]>;
type Cut = {
  steps: Head;
  mentions: Head;
  decisions: Head;
  posts: Head;
  jobs: Job[];
  sends: Sends | undefined;
};

function jobs(tx: Transaction, gate: Gate, host: Host, read: Read, through: Head, previous?: Cut) {
  const result: Job[] = [];
  const {
    senders,
    place,
    rooms,
    origin: { project, root },
  } = host;
  const { room, readers } = read;
  const build = (start: ProcessLedger.Starting) => rooms?.executable(start, { waiting: true });
  const seen = new Set<string>();
  for (const row of Result.getOrThrow(rows(tx, "os/steps", through.revision))) {
    const step = stepDecision(row);
    const { to, entry } = step;
    if (to.room !== room || !("to" in step.result)) continue;
    const target = step.result.to;
    if (
      seen.has(target.id) ||
      to.computer !== place ||
      to.name !== roomName(room) ||
      !Equal.equals(row.metadata.writer, { _tag: "runner" }) ||
      target.computer !== place ||
      target.room !== room
    )
      throw unavailable();
    seen.add(target.id);
    const prior = previous?.jobs.find((j) => j.step.entry === entry);
    if (previous && !prior) continue;
    const flow = Result.getOrThrow(ProcessLedger.registration(tx, to.name, to.id)).original;
    if (
      !flow ||
      flow.role !== "flow" ||
      flow.parent?.id !== root ||
      flow.parent.process !== "root" ||
      flow.room !== room ||
      flow.place !== place ||
      !flow.version
    )
      throw unavailable();
    const receipt = Option.getOrThrow(tx.get("os/sends", row.id));
    const record = evidence(tx, receipt);
    const { saved } = record;
    if (
      !Decision.guards.accepted(saved.decision) ||
      saved.decision.entry !== entry ||
      receipt.position >= row.position ||
      !Equal.equals(saved.to, to) ||
      saved.project !== project ||
      saved.home !== place ||
      !Equal.equals(saved.senders, readersOf(step.senders)) ||
      !Equal.equals(
        Option.getOrThrow(tx.get(saved.decision.stream, entry)).metadata.identity,
        row.metadata.identity,
      )
    )
      throw unavailable();
    const { launch, selected, choices, launched } = launchOf(record.message);
    let data: ReturnType<typeof capture>;
    try {
      data = capture(
        tx,
        gate,
        senders,
        { project, place, readers },
        target.name,
        target.id,
        build,
        undefined,
        prior ? { sources: prior.points } : undefined,
        launched,
      );
    } catch (cause) {
      if (!previous && cause instanceof Revoked) continue;
      throw cause;
    }
    // The saved choices and the room's own version, too, are read after access is checked.
    choices();
    if (!build(flow)) throw unavailable();
    const first = data.sources[0] ?? data.gaps[0]!;
    const { start, point } = first;
    if (
      start.parent?.id !== to.id ||
      start.parent.process !== to.name ||
      start.room !== room ||
      start.program !== selected.source.registration ||
      start.version !== selected.version ||
      point.start <= receipt.position ||
      point.start >= row.position ||
      (launch.alias
        ? first.label !== launch.alias
        : !target.name.startsWith("unnamed/" + to.id + "/"))
    )
      throw unavailable();
    result.push({ ...data, step, record });
  }
  return result;
}

// Both transactions read the original prefix. Removal records and grant changes
// have no upper bound: a deletion or a new period invalidates the whole attempt.
function snapshot(
  tx: Transaction,
  gate: Gate,
  host: Host,
  read: Read,
  choice: typeof ExportChoice.Type,
  issuer: typeof ProcessLedger.Recipient.Service,
  prefix: Prefix | undefined,
  previous?: Cut,
) {
  const stream = Result.getOrThrow(roomAt(read.room, gate).read((name) => name));
  for (const id of read.route) Result.getOrThrow(gate.check(id, "read"));
  const posts = tx.head(stream);
  const decisions = tx.head("os/post-decisions");
  const mentions = previous?.mentions ?? tx.head("os/post-mentions");
  const steps = previous?.steps ?? tx.head("os/steps");
  if (
    previous &&
    (posts.revision < previous.posts.revision || decisions.revision < previous.decisions.revision)
  )
    throw unavailable();
  const all = records(tx, prefix, host.origin);
  const { items } = all;
  const visible = projectRoom(tx, prefix, stream, all, host.content, host.origin).all();
  const bound = previous?.decisions ?? decisions;
  const trace = postRows(items, visible, read, choice.includeMine, bound.position);
  const replies = choice.includeMine
    ? privateReplies(
        tx,
        gate,
        host.senders,
        read,
        items,
        visible,
        bound.position,
        mentions.position,
      )
    : undefined;
  if (replies) trace.push(...replies.rows);
  const sends = choice.includeMine ? ownSends(tx, read, issuer, previous?.sends) : undefined;
  const selected = jobs(tx, gate, host, read, steps, previous);
  const facts = ({ point, facts, journal, inbox }: Gap) => ({
    point,
    facts,
    journal,
    inbox: [...inbox],
  });
  const evidence = selected.map(({ step, record, sources, gaps }) => ({
    step,
    record,
    sources: sources.map(facts),
    gaps: gaps.map(facts),
  }));
  const bindings = [...items.values()].filter(
    (item) =>
      item.position <= bound.position &&
      item.request.room === read.room &&
      item.decision &&
      (item.decision._tag === "posted" ||
        (choice.includeMine && Equal.equals(readersOf(item.request.senders), read.readers))),
  );
  return {
    visible,
    trace,
    cut: { steps, mentions, posts, decisions, jobs: selected, sends },
    proof: { bindings, trace, evidence, details: replies?.details, sends: sends?.found },
  };
}

export const exportRoom = Effect.fnUntraced(
  function* (host: Host, read: Read, choice: typeof ExportChoice.Type) {
    const issuer = yield* ProcessLedger.Recipient;
    const inspect = (cut?: Cut) =>
      host.check((tx, gate, prefix) =>
        Result.map(host.verify(tx, read), () =>
          snapshot(tx, gate, host, read, choice, issuer, prefix, cut),
        ),
      );
    const first = yield* inspect();
    const rows = [...first.trace];
    for (const { step, record, sources, gaps } of first.cut.jobs) {
      yield* verify(record);
      for (const gap of gaps) rows.push(yield* gapRow(gap, step.senders[0], read));
      for (const source of sources)
        rows.push(...(yield* jobRows(source, step.senders[0], read, first.visible)));
    }
    if (first.cut.sends) rows.push(...(yield* sendRows(first.cut.sends)));
    const file = formatHistory(read.room, choice.format, rows);
    const final = yield* inspect(first.cut);
    if (!Equal.equals(first.proof, final.proof)) return yield* failure("denied");
    return file;
  },
  Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
);

// Reserve a private directory on the destination volume before asking for the
// file. A hard link publishes a complete inode and cannot replace another file.
export const saveHistory = Effect.fnUntraced(
  function* (
    path: string,
    release: Effect.Effect<typeof ExportFile.Type, SendFailed>,
    published?: (point: string) => void,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    const directory = yield* fs
      .makeTempDirectoryScoped({
        directory: paths.dirname(path),
        prefix: ".history-",
      })
      .pipe(Effect.mapError(unavailable));
    const file = yield* release;
    const stage = paths.join(directory, "history");
    yield* fs
      .writeFileString(stage, file.body, { mode: 0o600, flag: "wx" })
      .pipe(Effect.mapError(unavailable));
    // Once linked, even Escape during staging cleanup must report the saved point.
    yield* fs.link(stage, path).pipe(
      Effect.mapError(unavailable),
      Effect.tap(() => Effect.sync(() => published?.(file.through))),
      Effect.uninterruptible,
    );
    return file.through;
  },
  Effect.scoped,
  Effect.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)),
);
