import { NodeTerminal } from "@effect/platform-node";
import { run, type RoomFrame, type Row } from "@kalfa/fabsh/terminal";
import { Sender } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Deferred, Effect, Equal, Queue, Schema, Semaphore, Stream, Terminal } from "effect";
import { SecureRandom } from "effect/crypto";

import { Reader, readersOf } from "./Access.ts";
import type { fabsh } from "./Fabsh.ts";
import { mentionRows } from "./MentionRows.ts";
import type { Read } from "./Read.ts";
import { type Membership, PostRow, type Pull } from "./RoutingLedger.ts";
import { keyOf, type SendFailed } from "./Send.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);

type Reply = typeof Program.FollowReply.Type;
type Event = Extract<Extract<Reply, { changes: unknown }>["changes"][number], { _tag: "event" }>;
type Step = typeof import("@kalfa/fabsh/terminal").Row.cases.step.Type;
type Description = Pick<Step, "senders" | "at" | "text"> &
  (
    | { readonly kind: "line"; readonly result?: never }
    | { readonly kind?: "notice"; readonly result?: never }
    | { readonly kind?: "step"; readonly result: Step["result"] }
  );
type Shell = Pick<ReturnType<typeof fabsh>, "prompt">;

/** The authorized observer supplies attribution and meaning for each occurrence it can show. */
export type Update = void | {
  readonly read: Read;
  readonly reply: Reply;
  readonly describe: (event: Event) => Description | undefined;
};
const human = (id: string) => ({ id, name: id, starter: id });
const identity = (read: Read) => JSON.stringify(read.readers);
const authors = (author: PostRow["author"]) =>
  Sender.guards.agent(author)
    ? ([
        human(author.actsFor),
        { id: author.id, name: author.name, starter: author.actsFor },
      ] as const)
    : ([human(author.actsFor)] as const);

const occurrence = (send: PostRow["send"]) => "post:" + keyOf(send);
function posts(pin: Read, row: PostRow, answered: boolean): Row[] {
  if (row.room !== pin.room) return [];
  const fields = {
    project: pin.project,
    room: pin.room,
    id: occurrence(row.send),
    at: row.sentAt,
  };
  const reader = identity(pin);
  if (PostRow.guards.posted(row)) {
    const post: Row =
      row.removed !== undefined || row.words === undefined
        ? { ...fields, _tag: "removed" }
        : { ...fields, _tag: "talk", text: row.words, senders: authors(row.author) };
    return [
      post,
      ...mentionRows(row).map((result): Row => ({ ...fields, ...result, _tag: "mention", reader })),
    ];
  }
  if (!Equal.equals(pin.readers[0], readersOf([row.author])[0])) return [];
  if (PostRow.guards.pending(row)) return [{ ...fields, _tag: "pending", reader }];
  if (answered) return [];
  return [
    {
      ...fields,
      _tag: "refusal",
      text: PostRow.guards.notPosted(row) ? "Message not posted." : "Posting denied.",
      reader,
    },
  ];
}

function occurrences(pin: Read, update: Update): Row[] {
  if (!update || !Equal.equals(update.read, pin) || !("changes" in update.reply)) return [];
  const rows: Row[] = [];
  for (const change of update.reply.changes) {
    if (!("event" in change)) continue;
    const description = update.describe(change);
    if (!description) continue;
    const id = JSON.stringify([change.source, change.occurrence]);
    const { kind, result, ...content } = description;
    const fields = { ...content, project: pin.project, room: pin.room, id };
    rows.push(result ? { ...fields, _tag: "step", result } : { ...fields, _tag: kind ?? "notice" });
  }
  return rows;
}

const zero = Revision.make(0);
const status = (state: Membership) => ({
  joined: state._tag === "joined",
  revision: state.revision,
});
const temporary = (cause: SendFailed) =>
  cause.connection?.reason === "temporary" || (!cause.connection && cause.reason === "unavailable");
function next(
  read: Read,
  state: Membership,
  after: Revision,
  head: Revision,
  history?: Revision,
): Pull {
  if (history !== undefined) return { _tag: "history", read, after, head: history };
  if (state._tag === "away" || state.start > head) return { _tag: "personal", read, after, head };
  // A join never grants a subscription to earlier peer posts.
  if (after < state.start) return { _tag: "personal", read, after, head: state.start };
  return { _tag: "updates", read, join: state.join, after, head };
}

export const inTerminal = Effect.fnUntraced(function* (
  shell: Shell,
  path: string,
  updates: Stream.Stream<Update>,
) {
  const prompt = yield* shell.prompt(path);
  const { pin, membership, change, page, answered, issuer } = yield* prompt.display;
  const opened = yield* membership(pin);
  const refresh = yield* Queue.unbounded<void>();
  const frames = yield* Queue.unbounded<RoomFrame>();
  const serial = (yield* Semaphore.make(1)).withPermits(1);
  const retry = Stream.tick(recheck).pipe(Stream.drop(1));
  const wakes = Stream.succeed<Update>(undefined).pipe(
    Stream.concat(Stream.merge(updates, Stream.merge(Stream.fromQueue(refresh), retry))),
  );
  const changes: Parameters<typeof change>[0][] = [];
  const delayed: Update[] = [];
  let covered = zero;
  let history: Revision | undefined = opened.head;
  let requested = false;
  let opening = true;
  const refreshRows = Effect.fnUntraced(function* (update: Update, closing: boolean) {
    if (update && Equal.equals(update.read, pin)) delayed.push(update);
    const current = yield* serial(
      Effect.gen(function* () {
        if (opening && !closing) {
          opening = false;
          return opened;
        }
        while (changes.length) {
          yield* change(changes[0]!).pipe(Effect.retry({ times: 1, while: temporary }));
          changes.shift();
        }
        return yield* membership(pin);
      }),
    );
    if (requested) {
      requested = false;
      history = current.head;
      covered = zero;
    }
    const final: Row[] = [];
    let after = covered;
    let state = current.state;
    for (;;) {
      const pull = next(pin, state, after, current.head, history);
      const result = yield* serial(
        page(pull).pipe(
          Effect.retry({
            times: 1,
            while: (cause) => cause.reason === "unavailable" && !cause.connection,
          }),
          Effect.result,
        ),
      );
      if (result._tag === "Failure") {
        if (pull._tag !== "updates" || result.failure.reason !== "denied")
          return yield* result.failure;
        // A different prompt may have left mid-pull. A lost read still fails here.
        const now = yield* serial(membership(pin));
        if (now.state.revision === state.revision) return yield* result.failure;
        if (!closing) yield* Queue.offer(refresh, undefined);
        return final;
      }
      const part = result.success;
      state = part.state;
      const rows = part.rows.flatMap((row) =>
        posts(pin, row, answered(row.send.issuer, row.send.local)),
      );
      for (const report of part.reports) {
        for (const item of mentionRows(report))
          rows.push({
            ...item,
            _tag: "mention",
            project: pin.project,
            room: pin.room,
            at: report.sentAt,
            reader: identity(pin),
          });
      }
      if (part.through === current.head) {
        for (const item of delayed) rows.push(...occurrences(pin, item));
      }
      if (closing) final.push(...rows);
      else {
        // One page in flight. While looking back, resume peer delivery only
        // after Escape and a fresh check against the current join.
        const applied = yield* Deferred.make<boolean>();
        yield* Queue.offer(frames, {
          rows,
          membership: status(state),
          automatic: pull._tag === "updates",
          applied: (ok) => Deferred.succeed(applied, ok).pipe(Effect.asVoid),
        });
        if (!(yield* Deferred.await(applied))) return final;
        covered = part.through;
      }
      after = part.through;
      if (after === history) history = undefined;
      if (after === current.head) {
        delayed.length = 0;
        if (!closing && part.current > current.head) yield* Queue.offer(refresh, undefined);
        return final;
      }
    }
  });
  const producer = wakes.pipe(
    Stream.mapEffect((update) =>
      refreshRows(update, false).pipe(
        Effect.catchTag("SendFailed", (cause) =>
          temporary(cause) ? Effect.void : Effect.fail(cause),
        ),
      ),
    ),
    Stream.drain,
  );
  const rows = Stream.merge(Stream.fromQueue(frames), producer);
  const senders = pin.readers.map((actor) =>
    Reader.match(actor, {
      human: ({ id }) => human(id),
      agent: ({ id, owner }) => ({ id, name: id, starter: owner }),
    }),
  );
  yield* run(
    {
      project: pin.project,
      room: pin.room,
      label: path.split("/").at(-1) || "/",
      reader: identity(pin),
      destination: pin.room,
      membership: status(opened.state),
      roomAction: Effect.fnUntraced(function* (action, revision) {
        if (action === "history") requested = true;
        else if (action !== "resume")
          changes.push({
            _tag: action,
            read: pin,
            expected: Revision.make(revision),
            local: Program.DeliveryId.make(SecureRandom.uuidV4Unsafe()),
            sentAt: yield* Clock.currentTimeMillis,
          });
        yield* Queue.offer(refresh, undefined);
      }),
      finalRead: refreshRows(undefined, true),
      senders: [senders[0]!, ...senders.slice(1)],
      submit: (source, id) =>
        prompt.line(source, id).pipe(
          Effect.map((reply) => {
            const local = prompt.postId(id);
            return local ? { ...reply, occurrence: occurrence({ issuer, local }) } : reply;
          }),
          Effect.tap(() => Queue.offer(refresh, undefined)),
        ),
    },
    rows,
  );
}, Effect.scoped);

export const terminal = Effect.fnUntraced(function* (
  shell: Shell,
  path: string,
  updates: Stream.Stream<Update>,
) {
  const service = yield* NodeTerminal.make(() => false);
  yield* inTerminal(shell, path, updates).pipe(Effect.provideService(Terminal.Terminal, service));
}, Effect.scoped);
