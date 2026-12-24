import { createHash } from "node:crypto";

import { HumanId, ProjectId, Sender } from "@kalfa/identity";
import { RoomId, ControlOutcome } from "@kalfa/kernel";
import { EntryId, Position, Revision, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Result, Schema } from "effect";

import { operations as agents, Reply as AgentReply } from "./AgentWire.ts";
import { operations as approvals, Reply as ApprovalReply } from "./ApprovalWire.ts";
import { Lacking, Request } from "./Fabsh.ts";
import { Read } from "./Read.ts";
import { operations as removal, Reply as RemovalReply } from "./Removal.ts";
import { Query, Snapshot } from "./Requests.ts";
import { Query as Starts, Reply as StartsReply } from "./ScriptStarts.ts";
import { canonical, Decision, failure, keyOf, receipt, type SendFailed } from "./Send.ts";
import { Notice, SendResult } from "./SendResult.ts";
import { operations, Reply as ShareReply } from "./Share.ts";
import { rows, strict } from "./TreeLedger.ts";

export const Binding = Schema.Struct({
  project: ProjectId,
  root: Process.Id,
  issuer: Process.Id,
  prefix: Schema.NonEmptyString,
  grant: Schema.NonEmptyString,
  sender: Sender.cases.computer,
});
export type Binding = typeof Binding.Type;
export const Submission = Schema.Struct({
  to: ProcessLedger.Addressed.fields.to,
  local: Program.DeliveryId,
  message: Schema.Json,
  agent: Schema.optionalKey(Sender.cases.agent),
});
export type Submission = typeof Submission.Type;
export const Owner = Schema.TaggedUnion({
  project: { project: ProjectId, root: Process.Id },
  personal: Binding.fields,
});
export type Owner = typeof Owner.Type;
export const Call = Schema.Struct({
  origin: Owner,
  owner: Owner,
  send: ProcessLedger.Addressed.fields.send,
  senders: Schema.NonEmptyArray(Sender),
  to: ProcessLedger.Addressed.fields.to,
  message: Schema.Json,
  checked: Schema.optionalKey(Request),
  sourceHash: Schema.optionalKey(Schema.String),
});
export type Call = typeof Call.Type;
export const Reply = Schema.Union([
  Decision,
  Schema.TaggedStruct("pending", {}),
  Schema.TaggedStruct("failed", {
    reason: Schema.Literals(["unauthenticated", "invalid", "conflict", "unavailable", "denied"]),
  }),
]);
const Range = Schema.Struct({ start: Schema.Natural, end: Schema.Natural });
const { send: Send, to: To } = ProcessLedger.Addressed.fields;
const Target = Schema.TaggedUnion({
  private: {},
  found: {
    to: To,
    addressee: Schema.optionalKey(HumanId),
    binding: Schema.optionalKey(Schema.String),
  },
  missing: {},
  unavailable: {},
});
const Mention = Schema.Struct({ name: Schema.NonEmptyString, send: Send, target: Target });
export type Mention = typeof Mention.Type;
export const MentionResult = Schema.TaggedUnion({
  waiting: {},
  received: receipt,
  refused: { reason: Schema.Literals(["NoProcess", "invalid", "denied", "removed"]) },
});
export type MentionResult = typeof MentionResult.Type;
/** How the paid turn of a received mention stands. No reason with a name or an amount leaves the project. */
export const MentionTurn = Schema.Literals([
  "working",
  /** An earlier message of the same talk is not finished. */
  "queued",
  /** Nothing holds it but an earlier message, and nobody is there to run it. */
  "away",
  /** The budget holds it. */
  "held",
  /** It never started, so it cost nothing. */
  "unstarted",
  /** As `unstarted`, since the agent is not signed in. Only a prompt that says it reads this word hears it. */
  "signedOut",
  /** It started and has no answer. */
  "cut",
  /** It started, and somebody behind the post may not use the agent now, so its answer is kept back. */
  "withheld",
  "answered",
  /** Its post was removed before it started. */
  "removed",
]);
export type MentionTurn = typeof MentionTurn.Type;
const Report = Schema.Union([
  Schema.Struct({
    ...Mention.fields,
    result: MentionResult,
    /** Only in a reply to a pull with `answers`. */
    turn: Schema.optionalKey(MentionTurn),
  }),
  /** For a person who may not read the agent's room. It names neither. */
  Schema.Struct({
    send: Send,
    state: Schema.Literals(["waiting", "received", "refused"]),
    turn: Schema.optionalKey(MentionTurn),
  }),
]);
const Content = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
export const PostAttempt = Schema.Struct({
  project: ProjectId,
  owner: Process.Id,
  origin: Owner,
  send: Send,
  senders: Schema.NonEmptyArray(Sender),
  room: RoomId,
  read: Read,
  sentAt: Schema.Int,
  operation: Schema.Literal("post"),
  version: Schema.Literal(1),
  content: Content,
  mentions: Schema.Array(Mention),
  reserved: Schema.optionalKey(Schema.Literal(true)),
  /** The mention that an agent answers with this post. Only the project's own turns can say it. */
  answers: Schema.optionalKey(Schema.Struct({ post: Send, send: Send })),
});
export type PostAttempt = typeof PostAttempt.Type;
export const PostDecision = Schema.TaggedUnion({
  posted: { stream: Schema.NonEmptyString, entry: EntryId, revision: Revision, position: Position },
  refused: { reason: Schema.Literal("denied") },
  notPosted: {},
});
export type PostDecision = typeof PostDecision.Type;
const key = { room: RoomId, send: Send };
const fields = {
  ...key,
  author: Sender,
  sentAt: Schema.Int,
  words: Schema.optionalKey(Schema.String),
  removed: Schema.optionalKey(Position),
};
export const PostRow = Schema.TaggedUnion({
  posted: {
    ...fields,
    ...PostDecision.cases.posted.fields,
    mentions: Schema.optionalKey(Schema.Array(Report)),
    mentioned: Schema.optionalKey(Schema.Literal(true)),
    /** It answers a post of this reader. Only in a reply to a pull with `answers`. */
    answer: Schema.optionalKey(Schema.Literal(true)),
  },
  refused: { ...fields, reason: Schema.Literal("denied") },
  notPosted: fields,
  pending: fields,
});
export type PostRow = typeof PostRow.Type;
export const Membership = Schema.TaggedUnion({
  away: { revision: Revision },
  joined: { revision: Revision, join: EntryId, start: Revision },
});
export type Membership = typeof Membership.Type;
const attempt = { read: Read, expected: Revision, send: Send, sentAt: Schema.Int };
export const Change = Schema.TaggedUnion({ join: attempt, leave: attempt });
export type Change = typeof Change.Type;
export const ChangeResult = Schema.TaggedUnion({
  kept: { state: Membership },
  obsolete: { state: Membership },
});
const range = {
  read: Read,
  after: Revision,
  head: Schema.optionalKey(Revision),
  /** The computer knows `answer` and `turn`. Any other gets neither, and no answer to its own post before it joins. */
  answers: Schema.optionalKey(Schema.Literal(true)),
};
const Pull = Schema.TaggedUnion({
  history: range,
  personal: range,
  updates: { ...range, join: EntryId },
});
export type Pull = typeof Pull.Type;
const agent = Submission.fields.agent;
export const ExportChoice = Schema.Struct({
  format: Schema.Literals(["text", "jsonl"]),
  includeMine: Schema.Boolean,
});
export const ExportFile = Schema.Struct({
  room: RoomId,
  through: Schema.NonEmptyString,
  format: ExportChoice.fields.format,
  body: Schema.String,
});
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
    /** The start that this job answers. Only its own asker gets it, and only with `open`. */
    send: Schema.optionalKey(EntryId),
  }),
  // Empty when a program says a result with no words, as the export allows.
  text: Schema.String,
  // Only a program that declares its own room text can say these.
  result: Schema.optionalKey(Schema.Literals(["running", "passed", "failed", "canceled"])),
  // The nested step a result belongs to. Its name goes before the result. Any other row has it in its text.
  step: Schema.optionalKey(Schema.NonEmptyString),
  question: Schema.optionalKey(Schema.Literal(true)),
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
  /** The asker's starts that have no answer yet. A computer that knows the answers sends this, also when it is empty. */
  open: Schema.optionalKey(Schema.Array(EntryId)),
});
export type JobQuery = typeof JobQuery.Type;
export const JobReply = Schema.Struct({
  rows: Schema.Array(JobRow),
  after: Place,
  more: Schema.Boolean,
  /** Which of `open` the room refused, and which started a job that has nothing to tell yet. Only a reply to `open` has them. */
  refused: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ send: EntryId, reason: Schema.Literals(["occupied", "invalid"]) }),
    ),
  ),
  started: Schema.optionalKey(Schema.Array(EntryId)),
});
export type JobReply = typeof JobReply.Type;

const exportAttempt = Schema.String.check(Schema.isUUID(4));
const roomOperations = {
  exportRoom: { read: Read, choice: ExportChoice, attempt: exportAttempt, agent },
  followJobs: { ...JobQuery.fields, agent },
  changeMembership: { change: Change, agent },
  membership: { read: Read, agent },
  page: { request: Pull, agent },
  openRoom: { path: Schema.NonEmptyString, agent },
  preparePost: {
    send: Send,
    read: Read,
    content: Content,
    names: Schema.Array(Schema.NonEmptyString),
    agent,
  },
  post: { request: PostAttempt, words: Schema.String, agent },
  settle: { request: PostAttempt, agent },
  lookupPost: { ...key, agent },
  removePost: { ...key, agent },
  readPosts: { room: RoomId, agent },
};
export const RoomOperation = Schema.TaggedUnion(roomOperations);
export type RoomOperation = typeof RoomOperation.Type;
export const RoomOutcome = Schema.TaggedUnion({
  exported: { attempt: exportAttempt, file: ExportFile },
  jobRows: { reply: JobReply },
  changedMembership: { change: Change, result: ChangeResult },
  membership: { read: Read, state: Membership, head: Revision, lastRemoval: Revision },
  roomPage: {
    request: Pull,
    state: Membership,
    head: Revision,
    lastRemoval: Revision,
    through: Revision,
    // A null covers a scanned revision that has no row for this reader.
    entries: Schema.Array(Schema.NullOr(PostRow.cases.posted)),
    privateRows: Schema.Array(PostRow),
    reports: Schema.Array(PostRow.cases.posted),
  },
  openedRoom: { read: Read },
  preparedPost: { request: PostAttempt },
  postResult: { decision: PostDecision },
  roomPosts: { rows: Schema.Array(PostRow) },
  removed: {},
  pending: {},
});
export type RoomOutcome = typeof RoomOutcome.Type;
export const Operation = Schema.TaggedUnion({
  ...roomOperations,
  prepareControl: {
    pin: Read,
    path: Schema.NonEmptyString,
    prompt: Process.Id,
    local: Program.DeliveryId,
    entry: Schema.Literals(["prompt", "exec"]),
    source: Schema.NonEmptyString,
    question: Schema.optionalKey(Schema.NonEmptyString),
    agent,
  },
  decideControl: { reference: EntryId, agent },
  readControl: { reference: EntryId, agent },
  readResult: { send: Send, agent },
  readNotices: { pin: Read, agent },
  inspect: { ...Query.fields, agent },
  starts: { ...Starts.fields, agent },
  ...operations,
  ...approvals,
  ...removal,
  ...agents,
  submit: { request: Submission },
  route: { owner: Owner, request: Submission },
  receive: {},
  complete: { call: Call, decision: Decision },
  prepare: {
    keep: Schema.optionalKey(Schema.Literal(true)),
    /** The computer knows `launchRefused`. Any other gets the plain refusal it knows. */
    reasons: Schema.optionalKey(Schema.Literal(true)),
    /** The computer knows a `launchRefused` that names an unknown actor. */
    names: Schema.optionalKey(Schema.Literal(true)),
    /** The computer knows a `launchRefused` that names a service this project does not have, or a role that no process can be named after. */
    hosts: Schema.optionalKey(Schema.Literal(true)),
    /** The computer keeps a launch that has to wait. It knows `selections`, and a `launchRefused` with a reason. */
    waits: Schema.optionalKey(Schema.Literal(true)),
    /** The computer also knows why a process of the start file cannot be used. Any other gets the plain refusal it knows. */
    services: Schema.optionalKey(Schema.Literal(true)),
    agent: Submission.fields.agent,
    prompt: Process.Id,
    /** The room the prompt opened. The project refuses the line once the path leads anywhere else. */
    pin: Read,
    path: Schema.NonEmptyString,
    line: Schema.Struct({
      id: Program.DeliveryId,
      entry: Schema.Literals(["prompt", "exec"]),
      source: Schema.String,
      choices: Schema.Array(
        Schema.Struct({ name: Schema.String, room: Schema.String, origin: Range }),
      ),
    }),
  },
  commit: {
    source: Schema.optionalKey(Schema.String),
    send: Call.fields.send,
    fingerprint: Schema.NonEmptyString,
    agent: Submission.fields.agent,
  },
});
export type Operation = typeof Operation.Type;
/** The exact program a name stood for when the project looked. */
export const Picked = Schema.Struct({
  registration: Schema.NonEmptyString,
  room: RoomId,
  version: Schema.NonEmptyString,
});
export type Picked = typeof Picked.Type;
const picked = { selections: Schema.Array(Picked) };
/** The answers that tell a computer which programs its line stood for. */
export const Chosen = Schema.TaggedUnion({ local: picked, pending: picked });
export const Outcome = Schema.Union([
  Chosen,
  Schema.TaggedStruct("requests", { snapshot: Snapshot }),
  StartsReply,
  ShareReply,
  ApprovalReply,
  RemovalReply,
  AgentReply,
  RoomOutcome,
  // What `disconnect` alone says. Only a laptop that knows the word can ask for it.
  Schema.TaggedStruct("lineTold", { text: Schema.NonEmptyString }),
  // Why the project refused a typed input or connection. Only a laptop that sends those lines hears it.
  Schema.TaggedStruct("lineRefused", {
    code: Schema.String,
    explanation: Schema.String,
    range: Range,
    hint: Schema.optionalKey(Schema.String),
  }),
  Schema.TaggedStruct("controlPrepared", { reference: EntryId }),
  Schema.TaggedStruct("controlReply", { reply: ControlOutcome }),
  Schema.TaggedStruct("notices", { items: Schema.Array(Notice) }),
  Schema.TaggedStruct("sendResult", { result: Schema.optionalKey(SendResult) }),
  Reply,
  Schema.TaggedStruct("deliver", { calls: Schema.Array(Call) }),
  Schema.TaggedStruct("prepared", { call: Call }),
  Schema.TaggedStruct("launchRefused", { lacking: Lacking }),
  Schema.TaggedStruct("launchRefused", {
    reason: Schema.Literals(["denied", "ended", "changed", "invalid"]),
  }),
  Schema.TaggedStruct("local", {}),
  Schema.TaggedStruct("confirmationRequired", {}),
]);
export type Outcome = typeof Outcome.Type;
export const fingerprint = (data: Schema.Json) =>
  createHash("sha256").update(canonical(data)).digest("hex");

const Row = Schema.Struct({
  call: Call,
  source: Schema.optionalKey(Schema.String),
  decision: Schema.optionalKey(Decision),
  prompt: Schema.optionalKey(Process.Id),
  fingerprint: Schema.String,
});
const read = Schema.decodeUnknownSync(Row, strict);
type Item = Omit<typeof Row.Type, "fingerprint">;
type Stream = "outgoing" | "dispatched" | "forward" | "completed" | "prepared" | "answers";

export const validDecision = (call: Call, decision: typeof Decision.Type) =>
  Decision.match(decision, {
    accepted: ({ stream }) => stream === InboxLedger.streamOf(call.to.name),
    refused: () => true,
  });

function history(tx: Transaction, stream: Stream) {
  const entries = new Map<string, Item>();
  for (const row of Result.getOrThrow(rows(tx, "os/" + stream))) {
    const { fingerprint: hash, ...item } = read(row.body);
    const { call, decision, prompt } = item;
    const { owner, origin, senders, send, checked } = call;
    const identity = { _tag: "stamped", senders };
    if (
      row.type !== stream ||
      row.id !== keyOf(send) ||
      entries.has(row.id) ||
      !Equal.equals(row.metadata.writer, { _tag: "runner" }) ||
      !Equal.equals(row.metadata.identity, identity) ||
      fingerprint(item) !== hash ||
      (item.source !== undefined &&
        ((stream !== "outgoing" && stream !== "dispatched") ||
          fingerprint(item.source) !== call.sourceHash)) ||
      (call.sourceHash !== undefined &&
        (stream === "outgoing" || stream === "dispatched") &&
        item.source === undefined) ||
      owner.project !== origin.project ||
      owner.root !== origin.root ||
      (Owner.guards.personal(origin) && !Equal.equals(senders.at(-1), origin.sender)) ||
      (!checked &&
        send.issuer !==
          Owner.match(origin, { personal: (o) => o.issuer, project: (o) => o.root })) ||
      (checked &&
        (!Owner.guards.project(owner) ||
          !Equal.equals(checked.to, call.to) ||
          !Equal.equals(checked.message, call.message))) ||
      (stream === "prepared") !== (prompt !== undefined) ||
      (stream === "completed" || stream === "answers") !== (decision !== undefined) ||
      (decision && !validDecision(call, decision))
    )
      throw new Error("invalid routing entry");
    entries.set(row.id, item);
  }
  return entries;
}

/** What must still hold in the very transaction that saves. */
type Check = (tx: Transaction, call: Call) => Result.Result<void, SendFailed>;
/** What the same transaction saves beside it. */
type Beside = (tx: Transaction, call: Call) => void;

/**
 * Both the project and a laptop keep mail. Only the project's writes for a computer give `put` a check: a laptop's own
 * Ledger holds no membership to check against.
 */
export function mail(ledger: Ledger["Service"]) {
  const transaction = <A>(step: Parameters<typeof ledger.transaction<A>>[0]) =>
    ledger.transaction(step).pipe(
      Effect.mapError((cause) => failure("unavailable", cause)),
      Effect.catchDefect((cause) => Effect.fail(failure("unavailable", cause))),
    );
  const all = (stream: Stream) => transaction((tx) => history(tx, stream));
  const put = (stream: Stream, proposed: Item, check?: Check, beside?: Beside) =>
    transaction((tx) => {
      const checked = check?.(tx, proposed.call);
      if (checked && Result.isFailure(checked)) return Result.fail(checked.failure);
      const existing = history(tx, stream);
      // Choose the prompt issuer in the transaction that first records it.
      // Two connections can prepare different lines of the same prompt.
      let item = proposed;
      if (stream === "prepared") {
        const prior = [...existing.values()].find(
          (row) =>
            row.prompt === proposed.prompt && Equal.equals(row.call.origin, proposed.call.origin),
        );
        if (prior) {
          const { call } = proposed;
          item = {
            ...proposed,
            call: { ...call, send: { ...call.send, issuer: prior.call.send.issuer } },
          };
        }
      }
      const key = keyOf(item.call.send);
      const previous = existing.get(key);
      if (previous)
        return Equal.equals(previous, item)
          ? Result.succeed(previous.call)
          : Result.fail(failure("conflict"));
      const append = (name: Stream) =>
        Result.getOrThrow(
          tx.append("os/" + name, key, {
            type: name,
            body: { ...item, fingerprint: fingerprint(item) },
          }),
        );
      if (stream === "completed" || stream === "answers") {
        const source = history(tx, stream === "completed" ? "forward" : "dispatched").get(key);
        if (!Equal.equals(source?.call, item.call)) return Result.fail(failure("conflict"));
      }
      append(stream);
      if (stream === "outgoing") append("dispatched");
      beside?.(tx, item.call);
      return Result.succeed(item.call);
    }).pipe(Effect.flatMap(Effect.fromResult));
  const pending = (where: "forward" | "outgoing") =>
    transaction((tx) => {
      const work = history(tx, where);
      if (where === "outgoing") {
        const dispatch = history(tx, "dispatched");
        if (!Equal.equals([...work], [...dispatch])) throw new Error("missing dispatch");
      }
      const saved = history(tx, where === "forward" ? "completed" : "answers");
      for (const [key, item] of saved) {
        if (!Equal.equals(work.get(key)?.call, item.call)) throw new Error("detached decision");
        work.set(key, item);
      }
      return work;
    });
  return { put, all, pending };
}
