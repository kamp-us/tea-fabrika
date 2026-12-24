import { NodeTerminal } from "@effect/platform-node";
import { read as readLine } from "@kalfa/fabsh";
import {
  runWithCompletion,
  type Reminder,
  type RoomFrame,
  type Row,
  type Preferences,
  type Sent,
} from "@kalfa/fabsh/terminal";
import { Sender } from "@kalfa/identity";
import { Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Equal,
  FiberHandle,
  Match,
  Queue,
  Schema,
  type Scope,
  Semaphore,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { SecureRandom } from "effect/crypto";

import { Reader, readersOf } from "./Access.ts";
import type { fabsh } from "./Fabsh.ts";
import { settings } from "./HostSettings.ts";
import { mentionRows } from "./MentionRows.ts";
import type { Read } from "./Read.ts";
import type { Snapshot } from "./Requests.ts";
import { saveHistory } from "./RoomExport.ts";
import type { JobQuery, JobRow } from "./RoutingLedger.ts";
import { type Membership, PostRow, type Pull } from "./RoutingLedger.ts";
import { startRow } from "./ScriptStarts.ts";
import { keyOf, SendFailed } from "./Send.ts";
import type { SendDoor } from "./Tree.ts";
import { typed } from "./TypedLines.ts";
import type { Shown } from "./Waiting.ts";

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
// Legacy hosts supply an explicit snapshot and an ordinary line caller.
type View = Pick<Display, "pin" | "read" | "issuer" | "answered"> &
  Partial<
    Pick<
      Display,
      | "notices"
      | "questions"
      | "confirmations"
      | "refresh"
      | "membership"
      | "change"
      | "page"
      | "unread"
      | "followJobs"
      | "inspect"
      | "resolve"
      | "starts"
      | "restarts"
      | "waiting"
    >
  >;
type Bound = Pick<Prompt, "line" | "postId"> &
  Partial<Pick<Prompt, "submit" | "look" | "exportHistory" | "canExport" | "lineId">> & {
    /** Where a typed file name points, when the person's folder is not this process's. */
    readonly locate?: (path: string) => string;
    readonly display: Effect.Effect<View, SendFailed>;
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

function requests({ local, team, jobs, available, unsent = [] }: Snapshot) {
  const entry = (where: string) => (item: Snapshot["team"][number]) => {
    const { send, source, receipt, work, outcome, name, operation } = item;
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
    // Keep the local uncertainty. Only the receipt for this exact send can establish its job.
    const checked =
      receipt._tag === "uncertain"
        ? team.find((saved) => Equal.equals(saved.send, send) && saved.source === source)
        : item;
    const job = checked?.job;
    const current = checked?.current;
    const changed = job && current && current !== job;
    // The rows of the room that say the same: what the job answered, and the line itself.
    const occurrences = [
      ...(item.occurrences ?? []).map((key) => JSON.stringify([job, key])),
      ...(receipt._tag === "placed" && source !== undefined ? [typedId(typed + keyOf(send))] : []),
    ];
    return {
      id: where + keyOf(send),
      text: source ?? operation + " " + name,
      detail: [
        where + " · " + placed + " · " + progress,
        result,
        ...(job ? ["id " + job] : []),
        ...(changed ? ["Name changed to " + current] : []),
      ],
      ...(source !== undefined && (receipt._tag !== "uncertain" || (available && job && current))
        ? { source }
        : {}),
      ...(current ? { binding: current } : {}),
      ...(occurrences.length ? { occurrences } : {}),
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
    ...unsent.map(({ id, source, detail }) => ({ id, text: source, source, detail: [detail] })),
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

/** A line that this very reader typed to a job, as the project tells it. Its words are shown and never read. */
const isTyped = (pin: Read, { source, occurrence, job, result, question }: JobRow) =>
  occurrence.startsWith(typed) &&
  source === job.id &&
  job.starter === pin.readers[0].id &&
  !result &&
  !question;
const typedId = (occurrence: string) => JSON.stringify(["job", occurrence]);
const typedStart = typedId(typed).slice(0, -2);
const jobLine = (pin: Read, me: ReturnType<typeof human>, row: JobRow): Row => {
  const { at, text, job } = row;
  const fields = { project: pin.project, room: pin.room, at, text };
  if (isTyped(pin, row)) {
    const name = Reader.guards.agent(pin.readers[0]) ? job.name : me.name;
    return { ...fields, _tag: "line", id: typedId(row.occurrence), senders: [{ ...me, name }] };
  }
  return {
    ...fields,
    ...(row.result
      ? { _tag: "step", result: row.result, ...(row.step ? { step: row.step } : {}) }
      : { _tag: row.question ? "question" : "notice" }),
    // Its own id. A caller's update can describe the same event in other words.
    id: JSON.stringify(["job", row.source, row.occurrence]),
    senders: [{ id: job.id, name: job.name, starter: job.starter }],
  };
};
const zero = Revision.make(0);
const status = (state: Membership) => ({
  joined: state._tag === "joined",
  revision: state.revision,
});
const temporary = (cause: SendFailed) =>
  cause.connection?.reason === "temporary" || (!cause.connection && cause.reason === "unavailable");
/** This prompt shows an agent's answer to its own person, joined or not, and how a mention's turn stands. */
const knows = { answers: true } as const;
function next(
  read: Read,
  state: Membership,
  after: Revision,
  head: Revision,
  history?: Revision,
): Pull {
  if (history !== undefined) return { _tag: "history", read, after, head: history, ...knows };
  if (state._tag === "away" || state.start > head)
    return { _tag: "personal", read, after, head, ...knows };
  // A join never grants a subscription to earlier peer posts.
  if (after < state.start) return { _tag: "personal", read, after, head: state.start, ...knows };
  return { _tag: "updates", read, join: state.join, after, head, ...knows };
}

type Unread = NonNullable<Display["unread"]>;
type Action = NonNullable<Parameters<Unread>[0]>;
// A choice waits here, unchanged, until the project confirms or refuses it.
const remind = Effect.fnUntraced(function* (unread: Unread, wake: Effect.Effect<unknown>) {
  const shown = yield* Queue.unbounded<Reminder | undefined>();
  const actions: Action[] = [];
  let recovering = false;
  let last: Reminder | undefined;
  const ask = Effect.fnUntraced(function* () {
    const action = actions[0];
    const now = yield* unread(action, recovering);
    recovering = false;
    if (action) actions.shift();
    if (!now) actions.length = 0;
    last = now && {
      unread: now.unread,
      mentions: now.mentions,
      mode: now.mode,
      flagged: now.flags.length > 0,
      alert: now.alerts > 0,
      waiting: actions.length > 0,
      gap: now.missed,
    };
    yield* Queue.offer(shown, last);
  });
  return {
    changes: Stream.fromQueue(shown),
    act: (action: Action) =>
      Effect.suspend(() => {
        if (!Equal.equals(actions.at(-1), action)) actions.push(action);
        return Effect.asVoid(wake);
      }),
    /** Part of each checked refresh, so this never adds a second request to a slow line. */
    check: Effect.gen(function* () {
      do yield* ask();
      while (actions.length);
    }),
    /** What a lost connection missed is catch-up, not news. */
    lost: Effect.sync(() => {
      recovering = true;
    }),
  };
});

const startIn = (source: string) => readLine(source, "prompt").nodes[0]?._tag === "start";
const saysYes = (source: string) => {
  const node = readLine(source, "prompt").nodes[0];
  return node?._tag === "control" && !!node.yes;
};
/** The starts of this person that left and have no answer yet, as one prompt follows them. */
const followStarts = Effect.fnUntraced(function* (
  /** What this computer knows now. */
  waiting: Effect.Effect<readonly Shown[], SendFailed>,
  lineId: (key: Program.DeliveryId) => Program.DeliveryId | undefined,
  after: number,
  /** Asks the project for rows once more. */
  again: Effect.Effect<unknown>,
) {
  const events = yield* Queue.unbounded<{ sent: readonly Sent[]; shown: readonly Shown[] }>();
  const oneRead = (yield* Semaphore.make(1)).withPermits(1);
  const wake = yield* Queue.sliding<void>(1);
  const series = yield* FiberHandle.make();
  const typed: Program.DeliveryId[] = [];
  const settled = new Set<string>();
  const named = new Set<string>();
  const sending = new Set<Program.DeliveryId>();
  let open: readonly Sent[] = [];
  let away = false;
  let heard = false;
  let held = false;
  /** Rows come with a wake or every ten seconds. A start is asked about sooner, each time after twice the wait. */
  const chase = Effect.gen(function* () {
    let wait = 500;
    for (let past = wait; past < Duration.toMillis(recheck); past += wait) {
      yield* Effect.sleep(wait);
      if (away || !open.length) return;
      yield* again;
      wait *= 2;
    }
  });
  const settle = (ids: Iterable<string>) => {
    for (const id of ids) settled.add(id);
    open = open.filter(({ id }) => !settled.has(id));
  };
  const read = oneRead(
    Effect.gen(function* () {
      const shown = yield* waiting;
      const now = yield* Clock.currentTimeMillis;
      const before = open.length;
      const back = away;
      away = shown.some(({ sent }) => sent && !sent.connected);
      // With no connection the project cannot say more first, and what was said then stays.
      heard ||= away;
      held = false;
      open = shown.flatMap(({ id, text, sent }): Sent[] => {
        if (!sent || settled.has(id)) return [];
        const { local, connected: _, answered, ...rest } = sent;
        const entry = typed.find((key) => lineId(key) === local);
        // The first rows of a new prompt can hold the answer to an older start. What was never said here needs no word then.
        if (!entry && !named.has(id)) {
          if (answered) return [];
          if (!heard) {
            held = true;
            return [];
          }
        }
        named.add(id);
        return [{ id, text, ...rest, ...(entry ? { entry } : {}) }];
      });
      const sent = open;
      if (before || shown.length) yield* Queue.offer(events, { sent, shown });
      // The reply to a typed line says first how it ended.
      settle(
        sent.flatMap(({ id, entry, end, since }) =>
          end && !(entry && sending.has(entry)) && (!end.quiet || now - since >= after) ? [id] : [],
        ),
      );
      if (back && !away && open.length) yield* FiberHandle.run(series, chase);
      return sent;
    }),
  );
  return {
    settle,
    wake: Queue.offer(wake, undefined),
    /** The project told this prompt of all jobs that it asked about. */
    heard: Effect.suspend(() => {
      if (heard) return Effect.void;
      heard = true;
      return Queue.offer(wake, undefined);
    }),
    changes: Stream.fromQueue(events),
    /** This computer knows at any moment if the connection is up, so it looks often while a start is open. */
    look: Effect.gen(function* () {
      for (;;) {
        yield* Effect.ignore(read);
        yield* Effect.sleep(sending.size || open.length || held ? "1 second" : recheck).pipe(
          Effect.raceFirst(Queue.take(wake)),
        );
      }
    }),
    submit: <A extends { readonly _tag: string; readonly request?: unknown }>(
      id: Program.DeliveryId,
      submission: Effect.Effect<A>,
    ) =>
      Effect.gen(function* () {
        typed.push(id);
        sending.add(id);
        yield* Queue.offer(wake, undefined);
        const reply = yield* submission;
        const known = yield* read.pipe(Effect.orElseSucceed((): readonly Sent[] => []));
        const sent = known.find(({ entry }) => entry === id);
        if (!sent) return reply;
        if (reply._tag !== "accepted" && (reply._tag !== "pending" || reply.request))
          settle([sent.id]);
        else yield* FiberHandle.run(series, chase);
        return { ...reply, sent };
      }).pipe(Effect.ensuring(Effect.sync(() => sending.delete(id)))),
  };
});

export const inTerminal = Effect.fnUntraced(function* (
  shell: Shell,
  path: string,
  updates: Stream.Stream<Update>,
  preferences: Partial<typeof Preferences.Type> = {},
) {
  const prompt = yield* shell.prompt(path);
  const {
    pin,
    questions,
    membership,
    change,
    page,
    unread,
    read,
    notices = Effect.succeed([]),
    confirmations = Effect.succeed([]),
    restarts = Effect.succeed([]),
    resolve,
    answered,
    issuer,
    inspect,
    starts: scriptStarts,
    waiting,
    refresh: project,
    followJobs,
  } = yield* prompt.display;
  const refresh = yield* Queue.unbounded<boolean>();
  const retry = Stream.tick(recheck).pipe(Stream.drop(1));
  const questionChanges = yield* Queue.sliding<void>(1);
  // These lines come from this computer, so they show with no connection too.
  const requestRows = (lines: readonly Shown[]) =>
    Effect.map(Clock.currentTimeMillis, (at) =>
      lines.flatMap(({ id, text, sent }): Row[] =>
        sent
          ? []
          : [
              {
                _tag: "request",
                id,
                text,
                project: pin.project,
                room: pin.room,
                at,
                reader: identity(pin),
              },
            ],
      ),
    );
  // The ends that were not printed anywhere yet, by the line that says each.
  const untold = new Map<string, NonNullable<Shown["told"]>>();
  const known = waiting?.pipe(
    Effect.tap((lines) =>
      Effect.sync(() => {
        for (const { id, told } of lines) if (told) untold.set(id, told);
      }),
    ),
  );
  // Only the rows of jobs say how a start ended, so a prompt without them does not follow one.
  const starts =
    known && followJobs && prompt.lineId && membership && change && page
      ? yield* followStarts(
          known,
          prompt.lineId,
          preferences.sentAfter ?? 1000,
          Queue.offer(refresh, false),
        )
      : undefined;
  const waitingRows = starts
    ? Stream.merge(
        starts.changes.pipe(
          Stream.mapEffect(({ sent, shown }) =>
            Effect.map(requestRows(shown), (lines) => ({ sent, lines })),
          ),
        ),
        Stream.drain(Stream.fromEffect(starts.look)),
      )
    : known
      ? Stream.concat(Stream.succeed(undefined), Stream.tick(recheck)).pipe(
          Stream.mapEffect(() =>
            Effect.flatMap(known, requestRows).pipe(
              Effect.catchTag("SendFailed", () => Effect.succeed([])),
              Effect.map((lines) => ({ sent: [], lines })),
            ),
          ),
        )
      : Stream.empty;
  // Each merge can hold one more update back, so the updates pass only one.
  const signals = Stream.merge(
    Stream.map(updates, (update) => ({ update, recheck: true })),
    Stream.merge(
      Stream.map(retry, () => ({ update: undefined, recheck: true })),
      Stream.fromQueue(refresh).pipe(Stream.map((recheck) => ({ update: undefined, recheck }))),
    ),
  );
  const restartRows = restarts.pipe(
    Effect.map((all) =>
      all.map(({ id, at, by, text }): Row => ({
        _tag: "question",
        id: "restart:" + id,
        room: pin.room,
        project: pin.project,
        at,
        senders: [by],
        text,
      })),
    ),
    // The room's own rows never wait for this question.
    Effect.orElseSucceed((): Row[] => []),
  );
  const privateRows = Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    const own = (yield* notices).map(({ id, actor, text }): Row => ({
      _tag: "notice",
      transient: true,
      id,
      room: pin.room,
      project: pin.project,
      at,
      senders: [human(actor)],
      text,
    }));
    return [...(yield* restartRows), ...own];
  });
  const wakes = questions
    ? signals.pipe(Stream.tap(() => Queue.offer(questionChanges, undefined)))
    : signals;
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
  const observe = (rows: readonly Row[], updates: readonly Update[]) => {
    for (const item of updates)
      if (item && item.actorNames) {
        actors.clear();
        for (const name of item.actorNames) actors.add(name);
      }
    for (const row of rows) {
      if (row._tag === "line" && !row.id.startsWith(typedStart)) observeStart(row.text);
      if ("senders" in row) for (const sender of row.senders) actors.add(sender.name);
    }
  };
  const senders = pin.readers.map((actor) =>
    Reader.match(actor, {
      human: ({ id }) => human(id),
      agent: ({ id, owner }) => ({ id, name: id, starter: owner }),
      program: ({ id }) => human(id),
    }),
  );
  const { starter } = senders[0]!;
  const readStarts = Effect.fnUntraced(function* (closing: boolean) {
    const started = scriptStarts ? yield* scriptStarts.read(closing) : [];
    return {
      rows: started.map((start) => startRow(pin, starter, start)),
      shown: Effect.sync(() => scriptStarts?.shown(started)),
    };
  });
  const { exportHistory } = prompt;
  const save: Parameters<typeof runWithCompletion>[0]["saveHistory"] =
    prompt.canExport && exportHistory
      ? (path, format, includeMine, published) =>
          saveHistory(prompt.locate?.(path) ?? path, exportHistory(format, includeMine), published)
      : undefined;
  // A room read by id alone cannot distinguish revocation followed by a regrant.
  const readPosts = Effect.gen(function* () {
    const rows = yield* read;
    if (membership) yield* membership(pin);
    else if (!resolve || !path.startsWith("/") || !Equal.equals(yield* resolve(path), pin))
      return [];
    return rows.flatMap((row) => posts(pin, row, answered(row.send.issuer, row.send.local)));
  }).pipe(Effect.catchTag("SendFailed", () => Effect.succeed([])));
  const options = {
    ...(questions
      ? { questions: { ...questions, changes: Stream.fromQueue(questionChanges) } }
      : {}),
    ...(save ? { saveHistory: save } : {}),
    preferences,
    followsStarts: !!starts,
    printed: (ids: readonly string[]) =>
      Effect.forEach(
        ids,
        (id) => {
          const told = untold.get(id);
          untold.delete(id);
          // An end that could not be saved as told is said again.
          return told ? Effect.ignore(told) : Effect.void;
        },
        { discard: true },
      ),
    project: pin.project,
    room: pin.room,
    label: path.split("/").at(-1) || "/",
    reader: identity(pin),
    // The prompt reads this once. A rename under /users/ needs a prompt that can follow it first (4728).
    destination: path.startsWith("/users/") ? path : pin.room,
    ...(inspect ? { inspect: (job?: string) => Effect.map(inspect(job), requests) } : {}),
    readPosts,
    senders: [senders[0]!, ...senders.slice(1)],
    readNotices: notices.pipe(
      Effect.catchTag("SendFailed", (cause) =>
        temporary(cause) ? Effect.succeed(undefined) : Effect.fail(cause),
      ),
    ),
    recovered: Effect.gen(function* () {
      const jobs = yield* confirmations;
      const waiting = yield* restarts;
      return [
        ...jobs,
        ...waiting.map(({ id, line, text, waits }) => ({
          id,
          kind: "restart" as const,
          line,
          details: [text] as const,
          tail: waits,
        })),
      ];
    }).pipe(
      Effect.catchTag("SendFailed", (cause) =>
        cause.connection?.reason === "temporary" ? Effect.succeed(undefined) : Effect.fail(cause),
      ),
    ),
    refresh: prompt.line,
    ...(prompt.look ? { look: prompt.look } : {}),
    submit: (source, id, question, kind) =>
      // The prompt may know of a question that no frame has shown yet. So only a `--yes` that Enter confirmed goes out as its answer.
      (prompt.submit && (question || saysYes(source))
        ? prompt.submit(
            { source, ...(question ? { question } : {}), ...(kind ? { kind } : {}) },
            id,
          )
        : question
          ? Effect.succeed<Effect.Success<ReturnType<Prompt["line"]>>>({
              _tag: "confirmationRequired",
            })
          : prompt.line(source, id)
      ).pipe(
        Effect.map((reply) => {
          const local = prompt.postId(id);
          if (project && !local && reply._tag === "accepted") observeStart(source);
          return local ? { ...reply, occurrence: occurrence({ issuer, local }) } : reply;
        }),
        // Wake the rows after every submission. The reply itself already
        // supplies a current question, so keep it available for Tab.
        Effect.tap((reply) =>
          Queue.offer(refresh, !(reply._tag === "confirmationRequired" && reply.question)),
        ),
        (line) => (starts && startIn(source) ? starts.submit(id, line) : line),
      ),
  } satisfies Parameters<typeof runWithCompletion<SendFailed, SendDoor>>[0];
  if (!membership || !change || !page) {
    // A snapshot grants history once, never a subscription. Recheck access for
    // removals, private outcomes and this reader's process updates.
    const display = (row: PostRow) => posts(pin, row, answered(row.send.issuer, row.send.local));
    let opening = true;
    const delayed: Update[] = [];
    const refreshRows = Effect.fnUntraced(function* (update: Update, closing: boolean) {
      if (update && Equal.equals(update.read, pin)) delayed.push(update);
      const visible = (yield* read).flatMap((row) => {
        const rows = display(row);
        if (opening || Equal.equals(pin.readers[0], readersOf([row.author])[0])) return rows;
        return rows.filter((item) => item._tag === "removed" || item._tag === "mention");
      });
      const own = yield* privateRows;
      opening = false;
      const started = yield* readStarts(closing);
      const rows = [
        ...visible,
        ...started.rows,
        ...own,
        ...delayed.flatMap((item) => occurrences(pin, item)),
      ];
      if (project) observe(rows, delayed);
      delayed.length = 0;
      yield* started.shown;
      return rows;
    });
    const attempt = (update: Update) =>
      refreshRows(update, false).pipe(
        Effect.map((rows) =>
          project ? [{ refresh: project([...actors, ...aliases]) }, ...rows] : rows,
        ),
        Effect.catchTag("SendFailed", (cause) =>
          temporary(cause) ? Effect.succeed([]) : Effect.fail(cause),
        ),
      );
    const initial = yield* attempt(undefined);
    const personal = wakes.pipe(
      Stream.flatMap(({ update, recheck }) =>
        Stream.concat(
          Stream.succeed({ invalidate: true, recheck } as const),
          Stream.fromEffect(attempt(update)).pipe(Stream.flattenIterable),
        ),
      ),
    );
    return yield* runWithCompletion(
      { ...options, finalRead: refreshRows(undefined, true) },
      Stream.merge(Stream.concat(Stream.fromIterable(initial), personal), waitingRows),
    );
  }
  // A temporary interruption after the pin leaves the editor available.
  // Wait for a checked observation before showing Join or Leave.
  const opened = yield* membership(pin).pipe(
    Effect.catchTag("SendFailed", (cause) =>
      temporary(cause) ? Effect.succeed(undefined) : Effect.fail(cause),
    ),
  );
  const { canPrompt } = yield* TerminalCapabilities.TerminalCapabilities;
  // Piped output shows no count and must not use up an alert.
  const reminders =
    unread && canPrompt ? yield* remind(unread, Queue.offer(refresh, false)) : undefined;
  type Frame = RoomFrame<SendFailed, SendDoor>;
  type Completion =
    | { invalidate: true; recheck: boolean }
    | { refresh: ReturnType<Display["refresh"]> };
  const frames = yield* Queue.unbounded<Frame | Completion>();
  const serial = (yield* Semaphore.make(1)).withPermits(1);
  const changes: Parameters<typeof change>[0][] = [];
  const delayed: Update[] = [];
  let covered = zero;
  let history: Revision | undefined = opened?.head;
  let requested = !opened;
  let opening = opened;
  const followId = () => Program.DeliveryId.make(SecureRandom.uuidV4Unsafe());
  // The place moves only with a reply that arrived. A lost one is asked for again.
  let place: Omit<JobQuery, "read"> = { follow: followId(), history: true };
  // Another person's live row shows only while the join it was read under still holds.
  const jobs: { row: JobRow; peer: boolean; join?: string }[] = [];
  const pullJobs = Effect.fnUntraced(
    function* (state: Membership) {
      if (!followJobs) return;
      for (;;) {
        const { rows, after, more, refused, started } = yield* serial(followJobs(place));
        // These answers have no row. The next look at this computer's own list says them.
        if (starts && (refused?.length || started?.length)) yield* starts.wake;
        for (const row of rows)
          jobs.push({
            row,
            peer: !place.history && row.job.starter !== pin.readers[0].id,
            ...(state._tag === "joined" ? { join: state.join } : {}),
          });
        const opened = place.after?.through !== after.through;
        place = { ...place, after };
        // The history is whole once a reply opens no job. What a busy job says after that must not hold back the posts.
        if (more && opened && place.history) continue;
        if (more) yield* Queue.offer(refresh, false);
        const { history: _, ...live } = place;
        place = live;
        if (starts) yield* starts.heard;
        return;
      }
    },
    // Posts go on without the jobs of a busy or lost connection.
    Effect.catchTag("SendFailed", (cause) => (temporary(cause) ? Effect.void : Effect.fail(cause))),
  );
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
      place = { follow: followId(), history: true };
    }
    yield* pullJobs(current.state);
    // Kept until every page is shown, so a stale page can be read again.
    const ready = jobs.toSorted((a, b) => a.row.position - b.row.position);
    const final: Row[] = [];
    let checkFinal: Effect.Effect<boolean, SendFailed, SendDoor> | undefined;
    let held = false;
    let after = covered;
    let state = current.state;
    for (;;) {
      const pull: Pull =
        personal || held
          ? { _tag: "personal", read: pin, after, head: current.head, ...knows }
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
        if (!closing) yield* Queue.offer(refresh, true);
        return;
      }
      const part = result.success;
      state = part.state;
      // A job's row goes after the last post saved before it.
      const last = part.through === current.head;
      const rows: Row[] = [];
      const peers = new Set<string>();
      const answers = new Map<string, string>();
      const job = ({ row, peer, join }: (typeof jobs)[number]) => {
        const line = jobLine(pin, senders[0]!, row);
        if (peer) {
          if (personal || held || state._tag !== "joined") return;
          if (join !== undefined && join !== state.join) return;
          peers.add(line.id);
        }
        if (row.job.send) answers.set(line.id, row.job.send);
        rows.push(line);
      };
      for (const row of part.rows) {
        if (PostRow.guards.posted(row))
          while (ready[0] && ready[0].row.position < row.position) job(ready.shift()!);
        rows.push(...posts(pin, row, answered(row.send.issuer, row.send.local)));
      }
      if (last) ready.splice(0).forEach(job);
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
      let started: Effect.Success<ReturnType<typeof readStarts>> | undefined;
      if (last) {
        started = yield* readStarts(closing);
        rows.push(...started.rows);
        rows.push(...(yield* privateRows));
        for (const item of delayed) rows.push(...occurrences(pin, item));
      }
      if (pull._tag === "updates") {
        for (const row of part.rows) {
          if (row.words !== undefined && !Equal.equals(pin.readers[0], readersOf([row.author])[0]))
            peers.add(occurrence(row.send));
        }
      }
      const valid = serial(membership(pin)).pipe(
        Effect.map(
          (now) =>
            now.state._tag === "joined" &&
            part.state._tag === "joined" &&
            now.state.join === part.state.join &&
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
        // Do not use held or stale peer rows as completion candidates.
        if (project) {
          observe(
            rows.filter((row) => !peers.has(row.id)),
            last ? delayed : [],
          );
          if (last && !peers.size)
            yield* Queue.offer(frames, { refresh: project([...actors, ...aliases]) });
        }
        const applied = yield* Deferred.make<Parameters<Frame["applied"]>[0]>();
        yield* Queue.offer(frames, {
          rows,
          membership: status(state),
          peers,
          answers,
          current: valid.pipe(
            Effect.tap((ok) => (ok ? Effect.void : Queue.offer(refresh, true))),
            Effect.catchTag("SendFailed", (cause) =>
              temporary(cause) ? Effect.succeed(false) : Effect.fail(cause),
            ),
          ),
          applied: (result) => Deferred.succeed(applied, result).pipe(Effect.asVoid),
        });
        const outcome = yield* Deferred.await(applied);
        if (outcome === "stale") return;
        starts?.settle(answers.values());
        if (started) yield* started.shown;
        if (project && peers.size) {
          if (outcome === "covered")
            observe(
              rows.filter((row) => peers.has(row.id)),
              [],
            );
          if (last) yield* Queue.offer(frames, { refresh: project([...actors, ...aliases]) });
        }
        if (outcome === "held") held = true;
        if (!held) covered = part.through;
      }
      after = part.through;
      if (after === history) history = undefined;
      if (after === current.head) {
        if (checkFinal && !(yield* checkFinal)) return;
        delayed.length = 0;
        // A held row waits here, as a held post waits on the project.
        if (!held) jobs.length = 0;
        if (!closing && part.current > current.head) yield* Queue.offer(refresh, true);
        return final;
      }
    }
  });
  const producer = Stream.concat(Stream.succeed({ update: undefined, recheck: false }), wakes).pipe(
    Stream.mapEffect(({ update, recheck }) =>
      Queue.offer(frames, { invalidate: true, recheck }).pipe(
        Effect.andThen(refreshRows(update, false)),
        // A join or leave is settled by now, so the count follows it.
        Effect.andThen(reminders?.check ?? Effect.void),
        Effect.catchTag("SendFailed", (cause) => {
          if (!temporary(cause)) return Effect.fail(cause);
          // Losing a race to another prompt is no break in the connection.
          return cause.connection && reminders ? reminders.lost : Effect.void;
        }),
      ),
    ),
    Stream.drain,
  );
  yield* runWithCompletion(
    {
      ...options,
      frames: Stream.fromQueue(frames),
      ...(reminders ? { reminders } : {}),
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
        yield* Queue.offer(refresh, true);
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
    Stream.merge(producer, waitingRows),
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
  const service = yield* Effect.serviceOption(Terminal.Terminal);
  const current = service._tag === "Some" ? service.value : yield* NodeTerminal.make(() => false);
  yield* inTerminal(shell, path, updates, preferences).pipe(
    Effect.provideService(Terminal.Terminal, current),
  );
}, Effect.scoped);
