import { NodeTerminal } from "@effect/platform-node";
import { read as readLine } from "@kalfa/fabsh";
import { runWithCompletion, type Row, type Preferences } from "@kalfa/fabsh/terminal";
import { Sender } from "@kalfa/identity";
import type { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Equal, Match, Queue, Schema, type Scope, Stream, Terminal } from "effect";

import { Reader, readersOf } from "./Access.ts";
import type { fabsh } from "./Fabsh.ts";
import { settings } from "./HostSettings.ts";
import { mentionRows } from "./MentionRows.ts";
import type { Read } from "./Read.ts";
import type { Snapshot } from "./Requests.ts";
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
// The runner supplies refresh. Existing bound prompts can still display and submit without it.
type Bound = Omit<Prompt, "display"> & {
  readonly display: Effect.Effect<
    Omit<Display, "refresh"> & Partial<Pick<Display, "refresh">>,
    SendFailed
  >;
};
interface Shell {
  readonly prompt: (path: string) => Effect.Effect<Bound, never, Scope.Scope | SendDoor>;
}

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

function requests({ local, team, jobs, available }: Snapshot) {
  const entry = (where: string) => (item: Snapshot["team"][number]) => {
    const { send, source, receipt, work, outcome, job, name, operation } = item;
    const placed = Match.valueTags(receipt, {
      uncertain: () => "delivery uncertain",
      placed: () => "inbox received",
      refused: ({ reason }) => "private refusal " + reason,
    });
    const progress = Match.valueTags(work, {
      unknown: () => "work unknown",
      taken: () => "input taken",
      started: () => "started",
      refused: ({ reason }) => "work refused " + reason,
    });
    const result = outcome
      ? outcome._tag === "ended"
        ? "ended " + outcome.reason._tag
        : outcome.name + " " + JSON.stringify(outcome.data)
      : "result unknown";
    const current = item.current;
    const changed = job && current && current !== job;
    return {
      id: where + keyOf(send),
      text: source ?? operation + " " + name,
      detail: [
        where + " · " + placed + " · " + progress,
        result,
        ...(job ? ["id " + job] : []),
        ...(changed ? ["Name changed to " + current] : []),
      ],
      ...(source !== undefined ? { source } : {}),
      ...(current ? { binding: current } : {}),
      ...(item.occurrences
        ? { occurrences: item.occurrences.map((key) => JSON.stringify([job, key])) }
        : {}),
      ...(changed ? { warning: "name changed" } : {}),
    };
  };
  const detail = jobs.map(
    ({
      name,
      id,
      state,
      pid,
      last,
      starter,
      program,
      version,
      args,
      next,
      pending,
      children,
      remaining,
      waits,
      restart,
    }) => ({
      id: "job:" + id,
      text: (state === "ended" ? "Past job " : "Current job ") + "@" + name + " · " + state,
      detail: [
        "Next " + next + " · " + pending + " outstanding",
        "id " + id,
        pid ? "pid " + pid : "last life " + (last ?? "unknown"),
        "Started by " + (starter ?? "unknown"),
        program + " version " + version,
        "Arguments " + (args === undefined ? "unknown" : JSON.stringify(args)),
        ...(restart !== undefined ? ["Restart due " + restart] : []),
        ...waits.map((reason) => "Waiting for " + reason),
        ...remaining.map((n) => (n === 0 ? "Route exhausted" : n + " left on route")),
        ...children.map(
          (c) => c.name + " " + c.state + " " + c.program + " " + c.version + " id " + c.id,
        ),
      ],
    }),
  );
  return [
    ...local.map(entry("Local pending")),
    ...team.map(entry("Team")),
    ...(!team.length
      ? [
          {
            id: "empty",
            text: available
              ? "No team record · delivery uncertain"
              : "Team unavailable · delivery uncertain",
          },
        ]
      : []),
    ...detail,
  ];
}

export const inTerminal = Effect.fnUntraced(function* (
  shell: Shell,
  path: string,
  updates: Stream.Stream<Update>,
  preferences: Partial<typeof Preferences.Type> = {},
) {
  const prompt = yield* shell.prompt(path);
  const { pin, read, answered, issuer, inspect, refresh: project } = yield* prompt.display;
  const refresh = yield* Queue.unbounded<void>();
  // A contributor can see a later refusal without seeing a waiting row.
  // Keep checking the authorized view even if the last read failed.
  const retry = Stream.tick(recheck).pipe(Stream.drop(1));
  const wakes = Stream.succeed<Update>(undefined).pipe(
    Stream.concat(Stream.merge(updates, Stream.merge(Stream.fromQueue(refresh), retry))),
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
    return [...visible, ...delayed.splice(0).flatMap((item) => occurrences(pin, item))];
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
    Stream.flatMap((update) =>
      Stream.succeed({ invalidate: true } as const).pipe(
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
      ...(inspect ? { inspect: (job?: string) => Effect.map(inspect(job), requests) } : {}),
      readPosts: permitted,
      finalRead: refreshRows(undefined),
      senders: [senders[0]!, ...senders.slice(1)],
      submit: (source, id) =>
        prompt.line(source, id).pipe(
          Effect.map((reply) => {
            const local = prompt.postId(id);
            if (project && !local && reply._tag === "accepted") observeStart(source);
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
  const { preferences } = yield* settings.pipe(
    Effect.mapError((connection) => new SendFailed({ reason: "unavailable", connection })),
  );
  const service = yield* NodeTerminal.make(() => false);
  yield* inTerminal(shell, path, updates, preferences).pipe(
    Effect.provideService(Terminal.Terminal, service),
  );
}, Effect.scoped);
