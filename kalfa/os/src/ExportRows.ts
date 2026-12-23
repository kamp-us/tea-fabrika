import { afterResult } from "@kalfa/fabsh";
import { Sender } from "@kalfa/identity";
import type { RoomDoor } from "@kalfa/kernel";
import type { Entry, Transaction } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Option, Result, Schema, Struct } from "effect";

import { readersOf } from "./Access.ts";
import { resources } from "./Continuity.ts";
import type { Gap, Source } from "./FollowLedger.ts";
import { deliveries, observations } from "./FollowSteps.ts";
import { scopeOf } from "./MentionAccess.ts";
import { mentionRows } from "./MentionRows.ts";
import { projectMentions } from "./Mentions.ts";
import { type projectRoom, type Records, unavailable } from "./PostLedger.ts";
import { access, proof, type Read } from "./Read.ts";
import {
  fingerprint,
  PostDecision,
  type ExportChoice,
  type ExportFile,
  type PostAttempt,
} from "./RoutingLedger.ts";
import { keyOf, stamp } from "./Send.ts";
import { strict } from "./TreeLedger.ts";

const at = Schema.Int;
const words = { at, text: Schema.String };
// The fields a program's own words have, with the host's time. A publication's text may be blank: one saved so must
// still be read.
const { cases } = Program.RoomWords;
const step = { ...Struct.omit(cases.step.fields, ["_tag"]), ...words };
const question = { ...Struct.omit(cases.question.fields, ["_tag"]), ...words };
const answer = { ...Struct.omit(cases.answer.fields, ["_tag"]), ...words };
// Only a declaration in the selected executable can opt an event into room history: with this schema, or with words of
// its own (`Program.say`).
// An echo has no second copy of the words. Resolve it against the original room post.
export const RoomPublication = Schema.TaggedUnion({
  step,
  notice: words,
  question,
  answer,
  line: {
    at,
    submission: Schema.Struct({
      send: ProcessLedger.Addressed.fields.send,
      content: Schema.NonEmptyString,
    }),
  },
});
const facts = { author: Schema.NonEmptyString, occurrence: Schema.NonEmptyString };
const job = { ...facts, job: Schema.NonEmptyString, starter: Schema.NonEmptyString };
const Row = Schema.TaggedUnion({
  post: { ...words, ...facts },
  reply: { ...words, occurrence: facts.occurrence },
  step: { ...step, ...job },
  question: { ...question, ...job },
  answer: { ...answer, ...job },
  line: { ...words, ...job },
  notice: { ...words, ...job },
  gap: { ...words, ...job },
});
type Row = typeof Row.Type;
// Results that share an ending follow its events, in the order their sends were accepted.
type Occurrence = { position: number; index: number; row: Row; accepted?: number };
export const author = (s: Sender) =>
  Sender.guards.agent(s) ? s.name + " (" + s.id + ", for " + s.actsFor + ")" : s.actsFor;
const opaque = (id: Schema.Json) => fingerprint(["room occurrence", id]);
type Posts = ReturnType<ReturnType<typeof projectRoom>["all"]>;

export function postRows(
  items: Records["items"],
  visible: Posts,
  read: Read,
  includeMine: boolean,
  through: number,
) {
  const rows: Occurrence[] = [];
  for (const { request, decision, position } of items.values()) {
    if (request.room !== read.room || !decision || position > through) continue;
    const { send, senders, sentAt: at } = request;
    const occurrence = opaque(["post", send]);
    if (PostDecision.guards.posted(decision)) {
      const post = visible.get(keyOf(send));
      if (!post) throw unavailable();
      if (post.words !== undefined)
        rows.push({
          position: decision.position,
          index: 0,
          row: { _tag: "post", occurrence, at, author: author(post.author), text: post.words },
        });
    } else if (includeMine && Equal.equals(readersOf(senders), read.readers)) {
      const text = PostDecision.guards.refused(decision)
        ? "Posting denied."
        : "Message not posted.";
      rows.push({ position, index: 0, row: { _tag: "reply", at, text, occurrence } });
    }
  }
  return rows;
}

// Use the same recipient and redaction decisions as the installed terminal.
// A waiting mention has no reply yet. A settled reply belongs at its own Ledger position.
export function privateReplies(
  tx: Transaction,
  gate: RoomDoor["Service"],
  senders: PostAttempt["senders"],
  read: Read,
  items: Records["items"],
  visible: Posts,
  decisions: number,
  through: number,
) {
  const rows: Occurrence[] = [];
  const details = new Map<string, Read>();
  let state: Result.Result.Success<ReturnType<typeof access>> | undefined;
  for (const post of visible.values()) {
    if (post._tag !== "posted") continue;
    const { request, position } = items.get(keyOf(post.send))!;
    if (position > decisions || !request.mentions.length) continue;
    const report = projectMentions(tx, gate, senders, post, request, position);
    const lines = mentionRows(report);
    for (const [i, item] of (report.mentions ?? []).entries()) {
      if (("state" in item ? item.state : item.result._tag) === "waiting") continue;
      const reply = Option.getOrThrow(tx.get("os/post-mentions", keyOf(item.send)));
      if (reply.position > through) continue;
      if ("target" in item && item.target._tag === "found") {
        const scope = scopeOf(tx, read.project, item.target, post.position);
        for (const room of resources(item.target.to, scope)) {
          if (details.has(room)) continue;
          state ??= Result.getOrThrow(access(tx, read.project, senders));
          details.set(
            room,
            Result.getOrThrow(proof(state, room, read.project, read.computer, read.readers)),
          );
        }
      }
      rows.push({
        position: reply.position,
        index: 0,
        row: {
          _tag: "reply",
          occurrence: opaque(["mention", item.send]),
          at: post.sentAt,
          text: lines[i]!.text,
        },
      });
    }
  }
  return { rows, details: [...details.values()] };
}

type Details = NonNullable<Effect.Success<ReturnType<typeof observations>>>;
export type Told = {
  readonly position: number;
  readonly index: number;
  /** The input whose turn this belongs to. A step's first work has none. */
  readonly turn?: Program.DeliveryId;
  /** When the project saved it. */
  readonly savedAt: number;
  readonly said: typeof RoomPublication.Type;
  /** Who gave an answer: a person, not the step. */
  readonly by?: string;
  /** The event whose words cannot be read. Its bare name is told in their place. */
  readonly broken?: { readonly program: string; readonly event: string };
};

/** Why it ended, by the saved class alone. A refused question to a service has a line of its own, and only its asker reads more. */
const endingOf = (reason: { readonly _tag: string; readonly class?: string }) =>
  reason._tag === "defect" && reason.class === "Refused"
    ? "ended without an answer"
    : "ended (" + reason._tag + ")";

/**
 * What one step of a job says in the room: its first work, its events and its ending. The export and the prompt both
 * read this, so they tell the same. An event with no words is told by its bare name, never by its data. A nested step
 * that stopped with its job says nothing, since the job's own ending is the last word.
 */
export const tellStep = Effect.fnUntraced(function* ({ source, view, taken }: Details) {
  const { name: program, declaration } = Program.binding(source.program);
  const times = new Map<number, number>(
    [...source.journal, ...source.facts].map((row) => [row.position, row.arrivedAt]),
  );
  const told: Told[] = [];
  const say = (
    item: Omit<Told, "savedAt" | "said">,
    said: Program.RoomWords | typeof RoomPublication.Type,
  ) => {
    const savedAt = times.get(item.position)!;
    told.push({ ...item, savedAt, said: { at: savedAt, ...said } });
  };
  if (taken.size) {
    const position = Math.min(...Array.from(taken.values(), (input) => input.position));
    say({ position, index: 0 }, { _tag: "notice", text: "running" });
  }
  const questions = new Map<string, { position: number; head: string | undefined } | "answered">();
  for (const { turn, index, position, event, metadata } of view.events) {
    const item = { position, index, turn };
    if (ProcessLedger.Event.guards.ended(event)) {
      if (!source.point.owner || event.reason._tag !== "shutdown")
        say(item, { _tag: "notice", text: endingOf(event.reason) });
      continue;
    }
    const spoken = !declaration
      ? "none"
      : declaration.events[event.name] === RoomPublication
        ? Schema.decodeUnknownSync(RoomPublication, strict)(event.data)
        : Program.wordsFrom(declaration, event);
    if (spoken === "quiet") continue;
    if (typeof spoken === "string") {
      const broken = spoken === "broken" ? { broken: { program, event: event.name } } : {};
      say({ ...item, ...broken }, { _tag: "notice", text: event.name });
      continue;
    }
    if (spoken._tag === "question") {
      if (questions.has(spoken.question)) return yield* unavailable();
      questions.set(spoken.question, { position, head: spoken.head });
    }
    if (spoken._tag !== "answer") {
      say(item, spoken);
      continue;
    }
    const asked = questions.get(spoken.question);
    const delivery = Array.from(taken).find(([, t]) => t.input.id === turn);
    if (!asked || asked === "answered" || asked.head !== spoken.head || !delivery)
      return yield* unavailable();
    const [key, input] = delivery;
    // A queued input can arrive before the question. Receipts already bind its
    // inbox entry to a later taken input, whose turn must emit this answer.
    const entry = source.inbox.get(key);
    const chain = Option.getOrUndefined(stamp(metadata.identity));
    if (
      !entry ||
      entry.row.position <= asked.position ||
      !chain ||
      input.position >= position ||
      !Equal.equals(input.input.metadata, metadata)
    )
      return yield* unavailable();
    questions.set(spoken.question, "answered");
    say({ ...item, by: author(chain.senders[0]) }, spoken);
  }
  return told;
});

/** Names the program and the event, never the cause: it can hold the event's data. */
export const logBroken = ({ broken }: Told) =>
  broken
    ? Effect.logWarning("The words of a job's event cannot be read").pipe(
        Effect.annotateLogs(broken),
      )
    : Effect.void;

export const jobRows = Effect.fnUntraced(function* (
  source: Source,
  starter: Sender,
  read: Read,
  posts: Posts,
) {
  const rows: Occurrence[] = [];
  const details = yield* observations(
    source,
    { project: read.project, place: read.computer },
    "history",
  );
  if (!details) return rows;
  const job = source.start.id;
  for (const item of yield* tellStep(details)) {
    const { position, index, turn, said, by } = item;
    yield* logBroken(item);
    const base = {
      job,
      starter: author(starter),
      author: by ?? source.label,
      occurrence: opaque(turn ? ["job", job, turn, index] : ["job", job, "work"]),
    };
    if (!RoomPublication.guards.line(said)) {
      rows.push({ position, index, row: { ...base, ...said } });
      continue;
    }
    const {
      submission: { send, content },
      at,
    } = said;
    const post = posts.get(keyOf(send));
    if (
      !post ||
      !Equal.equals(post.send, send) ||
      post.room !== read.room ||
      !("position" in post) ||
      post.position >= position
    )
      return yield* unavailable();
    if (post.removed !== undefined) continue;
    if (post.words === undefined || fingerprint([send, post.words]) !== content)
      return yield* unavailable();
    rows.push({
      position,
      index,
      row: { ...base, _tag: "line", at, text: post.words, author: author(post.author) },
    });
  }
  return rows;
});

/** One row stands for all the steps of a job whose version is not installed. */
export const gapRow = Effect.fnUntraced(function* (
  gap: Gap,
  starter: Sender,
  read: Read,
  text = "This job's steps cannot be read, because its program version is no longer installed. It may have had none.",
) {
  yield* deliveries(gap, { project: read.project, place: read.computer });
  const { start: position, id: job } = gap.point;
  const { arrivedAt: at } = gap.facts.find((row) => row.position === position)!;
  const row: Row = {
    _tag: "gap",
    at,
    text,
    author: gap.label,
    occurrence: opaque(["job", job, "gap"]),
    job,
    starter: author(starter),
  };
  return { position, index: 0, row };
});

export const sendRow = (
  { issuer, local }: PostAttempt["send"],
  { position, arrivedAt: at }: Pick<Entry, "position" | "arrivedAt">,
  text: string,
  accepted: number,
): Occurrence => ({
  position,
  index: 0,
  accepted,
  row: { _tag: "reply", at, text, occurrence: opaque(["send outcome", issuer, local]) },
});

const safe = (text: string) =>
  JSON.stringify(text)
    .slice(1, -1)
    .replace(
      /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    );
function plain(row: Row) {
  const fields = [row.occurrence, String(row.at), row._tag];
  if ("author" in row) fields.push(row.author);
  if ("job" in row) fields.push(row.job, "started by " + row.starter);
  if ("question" in row) fields.push(row.question);
  if ("head" in row && row.head) fields.push(row.head);
  const line = Row.guards.step(row) ? row.result + afterResult(row.result, row.text) : row.text;
  return fields.map(safe).join(" · ") + ": " + safe(line);
}

export function formatHistory(
  room: string,
  format: (typeof ExportChoice.Type)["format"],
  rows: Occurrence[],
): typeof ExportFile.Type {
  const unique = new Map<string, Row>();
  const order = (a: Occurrence, b: Occurrence) =>
    a.position - b.position || (a.accepted ?? 0) - (b.accepted ?? 0) || a.index - b.index;
  for (const { row } of rows.sort(order)) {
    const prior = unique.get(row.occurrence);
    if (prior && !Equal.equals(prior, row)) throw unavailable();
    unique.set(row.occurrence, row);
  }
  const values = Array.from(unique.values());
  const last = values.at(-1);
  const through = last ? last.occurrence + " at " + last.at : "empty history";
  const lines =
    format === "text"
      ? [safe(room) + " · through " + through, ...values.map(plain)]
      : values.map((row) => JSON.stringify(row));
  return { room, through, format, body: lines.map((line) => line + "\n").join("") };
}
