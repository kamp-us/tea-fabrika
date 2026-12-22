import { NodeTerminal } from "@effect/platform-node";
import { run, type RoomFrame, type Row } from "@kalfa/fabsh/terminal";
import { Sender } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Clock,
  Deferred,
  Effect,
  Equal,
  Queue,
  Schema,
  type Scope,
  Semaphore,
  Stream,
  Terminal,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Reader, readersOf } from "./Access.ts";
import type { fabsh } from "./Fabsh.ts";
import { mentionRows } from "./MentionRows.ts";
import type { Read } from "./Read.ts";
import { type Membership, PostRow, type Pull } from "./RoutingLedger.ts";
import { keyOf, type SendFailed } from "./Send.ts";
import type { SendDoor } from "./Tree.ts";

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
type Prompt = Effect.Success<ReturnType<ReturnType<typeof fabsh>["prompt"]>>;
type Display = Omit<Effect.Success<Prompt["display"]>, "resolve">;
type Bound = Pick<Prompt, "line" | "postId"> & {
  readonly display: Effect.Effect<Display, SendFailed>;
};
interface Shell {
  readonly prompt: (path: string) => Effect.Effect<Bound, never, Scope.Scope | SendDoor>;
}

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
  const { pin, membership, change, page, read, answered, issuer } = yield* prompt.display;
  const refresh = yield* Queue.unbounded<void>();
  const retry = Stream.tick(recheck).pipe(Stream.drop(1));
  const wakes = Stream.merge(updates, Stream.merge(Stream.fromQueue(refresh), retry));
  const senders = pin.readers.map((actor) =>
    Reader.match(actor, {
      human: ({ id }) => human(id),
      agent: ({ id, owner }) => ({ id, name: id, starter: owner }),
    }),
  );
  const options = {
    project: pin.project,
    room: pin.room,
    label: path.split("/").at(-1) || "/",
    reader: identity(pin),
    destination: pin.room,
    senders: [senders[0]!, ...senders.slice(1)],
    submit: (source, id) =>
      prompt.line(source, id).pipe(
        Effect.map((reply) => {
          const local = prompt.postId(id);
          return local ? { ...reply, occurrence: occurrence({ issuer, local }) } : reply;
        }),
        Effect.tap(() => Queue.offer(refresh, undefined)),
      ),
  } satisfies Parameters<typeof run>[0];
  if (!membership || !change || !page) {
    // A snapshot grants history once, never a subscription. Recheck access for
    // removals, private outcomes and this reader's process updates.
    const project = (row: PostRow) => posts(pin, row, answered(row.send.issuer, row.send.local));
    let opening = true;
    const delayed: Update[] = [];
    const refreshRows = Effect.fnUntraced(function* (update: Update) {
      if (update && Equal.equals(update.read, pin)) delayed.push(update);
      const visible = (yield* read).flatMap((row) => {
        const rows = project(row);
        if (opening || Equal.equals(pin.readers[0], readersOf([row.author])[0])) return rows;
        return rows.filter((item) => item._tag === "removed" || item._tag === "mention");
      });
      opening = false;
      return [...visible, ...delayed.splice(0).flatMap((item) => occurrences(pin, item))];
    });
    const attempt = (update: Update) =>
      refreshRows(update).pipe(
        Effect.catchTag("SendFailed", (cause) =>
          temporary(cause) ? Effect.succeed([]) : Effect.fail(cause),
        ),
      );
    const initial = yield* attempt(undefined);
    const personal = wakes.pipe(Stream.mapEffect(attempt), Stream.flattenIterable);
    return yield* run(
      { ...options, finalRead: refreshRows(undefined) },
      Stream.concat(Stream.fromIterable(initial), personal),
    );
  }
  // A temporary interruption after the pin leaves the editor available.
  // Wait for a checked observation before showing Join or Leave.
  const opened = yield* membership(pin).pipe(
    Effect.catchTag("SendFailed", (cause) =>
      temporary(cause) ? Effect.succeed(undefined) : Effect.fail(cause),
    ),
  );
  type Frame = RoomFrame<SendFailed, SendDoor>;
  const frames = yield* Queue.unbounded<Frame>();
  const serial = (yield* Semaphore.make(1)).withPermits(1);
  const changes: Parameters<typeof change>[0][] = [];
  const delayed: Update[] = [];
  let covered = zero;
  let history: Revision | undefined = opened?.head;
  let requested = !opened;
  let opening = opened;
  const refreshRows = Effect.fnUntraced(function* (
    update: Update,
    closing: boolean,
    personal = false,
  ) {
    if (update && Equal.equals(update.read, pin)) delayed.push(update);
    const current = yield* serial(
      Effect.gen(function* () {
        if (opening && !closing) {
          const first = opening;
          opening = undefined;
          return first;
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
    let checkFinal: Effect.Effect<boolean, SendFailed, SendDoor> | undefined;
    let held = false;
    let after = covered;
    let state = current.state;
    for (;;) {
      const pull: Pull =
        personal || held
          ? { _tag: "personal", read: pin, after, head: current.head }
          : next(pin, state, after, current.head, history);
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
        return;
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
      const peers = new Set<string>();
      if (pull._tag === "updates") {
        for (const row of part.rows) {
          if (row.words !== undefined && !Equal.equals(pin.readers[0], readersOf([row.author])[0]))
            peers.add(occurrence(row.send));
        }
      }
      const valid = serial(membership(pin)).pipe(
        Effect.map(
          (now) =>
            pull._tag === "updates" &&
            now.state._tag === "joined" &&
            now.state.join === pull.join &&
            now.lastRemoval === part.lastRemoval &&
            now.head >= part.head,
        ),
      );
      if (closing) {
        if (peers.size) checkFinal ??= valid;
        final.push(...rows);
      } else {
        // A held page pins coverage. Still scan through the head for removals
        // and private outcomes, without fetching any more peer words.
        const applied = yield* Deferred.make<Parameters<Frame["applied"]>[0]>();
        yield* Queue.offer(frames, {
          rows,
          membership: status(state),
          peers,
          current: valid.pipe(
            Effect.tap((ok) => (ok ? Effect.void : Queue.offer(refresh, undefined))),
            Effect.catchTag("SendFailed", (cause) =>
              temporary(cause) ? Effect.succeed(false) : Effect.fail(cause),
            ),
          ),
          applied: (result) => Deferred.succeed(applied, result).pipe(Effect.asVoid),
        });
        const outcome = yield* Deferred.await(applied);
        if (outcome === "stale") return;
        if (outcome === "held") held = true;
        if (!held) covered = part.through;
      }
      after = part.through;
      if (after === history) history = undefined;
      if (after === current.head) {
        if (checkFinal && !(yield* checkFinal)) return;
        delayed.length = 0;
        if (!closing && part.current > current.head) yield* Queue.offer(refresh, undefined);
        return final;
      }
    }
  });
  const producer = Stream.concat(Stream.succeed<Update>(undefined), wakes).pipe(
    Stream.mapEffect((update) =>
      refreshRows(update, false).pipe(
        Effect.catchTag("SendFailed", (cause) =>
          temporary(cause) ? Effect.void : Effect.fail(cause),
        ),
      ),
    ),
    Stream.drain,
  );
  yield* run(
    {
      ...options,
      frames: Stream.fromQueue(frames),
      ...(opened ? { membership: status(opened.state) } : {}),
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
      // EOF paints all pages together. If the join changed while collecting
      // them, discard the buffer and recover only personal outcomes.
      finalRead: refreshRows(undefined, true).pipe(
        Effect.flatMap((rows) =>
          rows
            ? Effect.succeed(rows)
            : refreshRows(undefined, true, true).pipe(Effect.map((rows) => rows ?? [])),
        ),
      ),
    },
    producer,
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
