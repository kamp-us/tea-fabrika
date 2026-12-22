import { NodeTerminal } from "@effect/platform-node";
import { read as readLine } from "@kalfa/fabsh";
import { runWithCompletion, type Row, type Preferences } from "@kalfa/fabsh/terminal";
import { Sender } from "@kalfa/identity";
import type { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Clock, Schema, Effect, Equal, Queue, type Scope, Stream, Terminal } from "effect";

import { Reader, readersOf } from "./Access.ts";
import type { fabsh } from "./Fabsh.ts";
import { settings } from "./HostSettings.ts";
import { mentionRows } from "./MentionRows.ts";
import type { Read } from "./Read.ts";
import { PostRow } from "./RoutingLedger.ts";
import { keyOf, SendFailed } from "./Send.ts";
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
type Display = Effect.Success<Prompt["display"]>;
// A shell can supply the original post display without control reads or completion.
type View = Pick<Display, "pin" | "read" | "issuer" | "answered"> &
  Partial<Pick<Display, "notices" | "questions" | "refresh">>;
type Shell = {
  readonly prompt: (path: string) => Effect.Effect<
    Pick<Prompt, "line" | "submit" | "postId"> & {
      readonly display: Effect.Effect<View, SendFailed>;
    },
    never,
    Scope.Scope | SendDoor
  >;
};

/** The authorized observer supplies attribution and meaning for each occurrence it can show. */
export type Update = void | {
  readonly read: Read;
  readonly reply: Reply;
  readonly actorNames?: readonly string[];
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

export const inTerminal = Effect.fnUntraced(function* (
  shell: Shell,
  path: string,
  updates: Stream.Stream<Update>,
  preferences: Partial<typeof Preferences.Type> = {},
) {
  const prompt = yield* shell.prompt(path);
  const {
    pin,
    read,
    notices = Effect.succeed([]),
    questions = Effect.succeed([]),
    refresh: project,
    answered,
    issuer,
  } = yield* prompt.display;
  const refresh = yield* Queue.unbounded<{ update: Update; recheck: boolean }>();
  // A contributor can see a later refusal without seeing a waiting row.
  // Keep checking the authorized view even if the last read failed.
  const retry = Stream.tick(recheck).pipe(Stream.drop(1));
  const changes = Stream.merge(updates, retry).pipe(
    Stream.map((update) => ({ update, recheck: true })),
  );
  const wakes = Stream.succeed({ update: undefined, recheck: false }).pipe(
    Stream.concat(Stream.merge(changes, Stream.fromQueue(refresh))),
  );
  const permitted = Effect.map(read, (snapshot) =>
    snapshot.flatMap((row) => posts(pin, row, answered(row.send.issuer, row.send.local))),
  );
  // Defer projection of this reader's updates until a read succeeds. A wake
  // with no new events can still release the earlier occurrences in order.
  const delayed: Update[] = [];
  const refreshRows = Effect.fnUntraced(function* (update: Update) {
    if (update && Equal.equals(update.read, pin)) delayed.push(update);
    const visible = yield* permitted;
    const at = yield* Clock.currentTimeMillis;
    const privateRows: Row[] = (yield* notices).map(({ id, actor, text }) => ({
      _tag: "notice",
      transient: true,
      id,
      room: pin.room,
      project: pin.project,
      at,
      senders: [human(actor)],
      text,
    }));
    return [
      ...visible,
      ...privateRows,
      ...delayed.splice(0).flatMap((item) => occurrences(pin, item)),
    ];
  });
  const actors = new Set<string>();
  // A visible start gives us a name to recheck, never proof it is still bound.
  const aliases = new Set<string>();
  const observeStart = (source: string) => {
    const { nodes, faults } = readLine(source, "prompt");
    const node = nodes[0];
    if (faults.length || !node) return;
    const start = node._tag === "summon" ? node.start : node;
    if ("alias" in start && start.alias) aliases.add(start.alias.text);
  };
  const rows = wakes.pipe(
    Stream.flatMap(({ update, recheck }) =>
      Stream.succeed({ invalidate: true, recheck } as const).pipe(
        Stream.concat(
          Stream.fromEffect(
            refreshRows(update).pipe(
              Effect.map((rows) => {
                if (!project) return rows;
                if (update && Equal.equals(update.read, pin) && update.actorNames) {
                  actors.clear();
                  for (const name of update.actorNames) actors.add(name);
                }
                for (const row of rows) {
                  if (row._tag === "line") observeStart(row.text);
                  if ("senders" in row) for (const sender of row.senders) actors.add(sender.name);
                }
                return [{ refresh: project([...actors, ...aliases]) }, ...rows];
              }),
              // A temporary outage leaves the local line available for a fresh Enter.
              // Never show an event while the authority cannot check this reader.
              Effect.catchTag("SendFailed", (cause) =>
                cause.connection?.reason === "temporary" ? Effect.succeed([]) : Effect.fail(cause),
              ),
            ),
          ).pipe(Stream.flattenIterable),
        ),
      ),
    ),
  );
  const senders = pin.readers.map((actor) =>
    Reader.match(actor, {
      human: ({ id }) => human(id),
      agent: ({ id, owner }) => ({ id, name: id, starter: owner }),
    }),
  );
  yield* runWithCompletion(
    {
      preferences,
      project: pin.project,
      room: pin.room,
      label: path.split("/").at(-1) || "/",
      reader: identity(pin),
      finalRead: refreshRows(undefined),
      senders: [senders[0]!, ...senders.slice(1)],
      recovered: questions.pipe(
        Effect.catchTag("SendFailed", (cause) =>
          cause.connection?.reason === "temporary" ? Effect.succeed(undefined) : Effect.fail(cause),
        ),
      ),
      refresh: (source, id) => prompt.line(source, id),
      submit: (source, id, question) =>
        (question ? prompt.submit({ source, question }, id) : prompt.line(source, id)).pipe(
          Effect.map((reply) => {
            const local = prompt.postId(id);
            if (project && !local && reply._tag === "accepted") observeStart(source);
            return local ? { ...reply, occurrence: occurrence({ issuer, local }) } : reply;
          }),
          // Wake the rows after every submission. The reply itself already
          // supplies a current question, so keep it available for Tab.
          Effect.tap((reply) =>
            Queue.offer(refresh, {
              update: undefined,
              recheck: !(reply._tag === "confirmationRequired" && reply.question),
            }),
          ),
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
  const { preferences } = yield* settings.pipe(
    Effect.mapError((connection) => new SendFailed({ reason: "unavailable", connection })),
  );
  const service = yield* NodeTerminal.make(() => false);
  yield* inTerminal(shell, path, updates, preferences).pipe(
    Effect.provideService(Terminal.Terminal, service),
  );
}, Effect.scoped);
