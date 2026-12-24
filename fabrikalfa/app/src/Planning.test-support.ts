// The world of the planner's laws: one project in memory, or in a file that a law closes and opens again. Its people, rooms, tickets,
// reservations and paid-turn rows are the real ones. The planner is a script that asks to be paid as its owner's computer does, and that
// keeps what it was asked and what it said in a private book of its own. No model runs, and nothing here costs money.
import { expect } from "@effect/vitest";
import { NoSession, type StopReason } from "@kalfa/agents";
import { AgentsUnavailable } from "@kalfa/agents/ledger";
import type * as Agent from "@kalfa/agents/program";
import { Errors } from "@kalfa/codehost";
import type { brief } from "@kalfa/fabrika/tickets/read_ticket";
import * as work from "@kalfa/fabrika/work/plan_work";
import { Signature } from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/memory";
import { toRef } from "@kalfa/git/Ref";
import { NoSuchCommit, Repository, TimedOut } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";
import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  Membership,
  Sender,
  Sheet,
  Signed,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import {
  EntryId,
  Ledger,
  LedgerMiddleware,
  RemoteLedger,
  Revision,
  StorageFailed,
} from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { BranchHosts, PaidTurns, SendDoor, SendFailed, TurnRefused } from "@kalfa/os";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Scope,
  Stream,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import { TestClock } from "effect/testing";

import { turnHosts } from "./AgentTurns.ts";
import { gitSettings } from "./Changes.test-support.ts";
import { connectCriteria } from "./Criteria.test-support.ts";
import { type Desk, NoPlanner, plannerHost, type Planners } from "./Planning.ts";
import { briefs, texts, versionOf } from "./RoleBriefs.test-support.ts";
import { sources, target } from "./SessionFiles.test-support.ts";
import {
  help,
  key as idFor,
  memory,
  project,
  request,
  world as origins,
} from "./Tracker.test-support.ts";
import { empty, fact, member, operations } from "./Work.test-support.ts";

type Brief = typeof brief.Type;
type Store = Effect.Success<typeof memory>;
type Outcome = typeof work.prepared.success.Type.outcome;
type Command = typeof Sender.cases.command.Type;

const START = Process.Id.make("00000000-0000-4000-8000-0000000000aa");
const PLAN_WORK = "/packs/fabrika/work/plan_work";
const VERSION = ProgramVersion.make("a".repeat(64));
/** The room that every job starts in, and another one that a ticket can be filed in. */
const ROOM = "team";
export const rooms = { job: ROOM, other: "desk" } as const;
type Room = (typeof rooms)[keyof typeof rooms];
const readAll = (ledger: Ledger["Service"], stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0)));

/** An answer that is a plan, with the files it relies on. */
export const planText = (body = "Add the link.", files = "- src/help.ts") =>
  `# Plan\n\n${body}\n\n# Files this plan relies on\n\n${files}\n`;
/** A question with one pick that needs no more thinking and one that does. */
export const questionText = `# Question
Which page does Help open?

## Choice: support
Our own page at /support.

### Then
Build the support page.

## Choice: vendor
The page of the chat vendor.

${planText()}`;
export const question = {
  question: "Which page does Help open?",
  choices: [
    { name: "support", means: "Our own page at /support." },
    { name: "vendor", means: "The page of the chat vendor." },
  ],
};

type Said = Effect.Success<ReturnType<Planners["said"]>>;
export const ended = (text: string, more: { reason?: StopReason; whole?: boolean } = {}) =>
  ({ how: "ended", reason: "end_turn", whole: true, text, ...more }) as const satisfies Said;

const signer = Effect.fnUntraced(function* (name: string) {
  const label = Sheet.Label.make(name);
  const sheet = yield* Sheet.make(label);
  return Result.getOrThrow(Sheet.signer(sheet.words, label));
});

/** The project's people, one agent and two rooms, as rows of its own Ledger. Everybody may use the rooms until a law takes that away. */
const settle = Effect.fnUntraced(function* (store: Store) {
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, store.ledger),
  );
  type Signer = Effect.Success<ReturnType<typeof signer>>;
  const submit = (change: Change.Change, by: Signer) =>
    Effect.flatMap(Signed.make(change, by), (signed) => members.submit(signed));
  const login = Effect.fnUntraced(function* (human: HumanId, device: Signer) {
    const { key } = yield* signer("command");
    yield* submit(Change.Granted.make({ project, key, kind: "command" }), device);
    return Sender.cases.command.make({ key, actsFor: human });
  });
  const ada = HumanId.make("ada");
  const device = yield* signer("device");
  const sheet = (yield* signer("sheet")).key;
  yield* submit(Change.Created.make({ project, human: ada, device: device.key, sheet }), device);
  const owner = yield* login(ada, device);
  const join = Effect.fnUntraced(function* (name: string) {
    const human = HumanId.make(name);
    const invite = yield* signer("invite");
    const own = yield* signer("own");
    const invited = { project, human, invite: invite.key, brings: { _tag: "newHuman" } } as const;
    yield* submit(Change.Invited.make(invited), device);
    const accepted = { project, kind: "human", sheet: (yield* signer("paper")).key } as const;
    yield* members.submit(yield* Signed.accept(accepted, own, invite));
    yield* submit(
      Change.Granted.make({ project, key: own.key, kind: "human", invite: invite.key }),
      device,
    );
    const sender = yield* login(human, own);
    return { sender, key: own.key };
  });
  const { sender: asker, key: askerKey } = yield* join("bo");
  const { sender: other } = yield* join("cy");
  /** The asker is no member any more: the one key that made them one is taken out. */
  const leave = submit(Change.Revoked.make({ project, key: askerKey }), device);
  const named = { id: AgentId.make("agent:scribe"), name: AgentName.make("scribe") };
  yield* submit(Change.Joined.make({ project, agent: named }), device);
  const agent = Sender.cases.agent.make({ ...named, actsFor: ada });
  const write = Effect.fnUntraced(function* (
    ledger: Ledger["Service"],
    stream: string,
    type: string,
    body: Schema.Json,
  ) {
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed([owner])),
    );
    const metadata = { tree: { project, sentAt: 1 } };
    yield* ledger.append(
      stream,
      EntryId.make(crypto.randomUUID()),
      stamp({ type, body, metadata }),
    );
  });
  const subject = (who: Sender) =>
    Sender.guards.agent(who) ? "agent:" + encodeURIComponent(who.id) : "human:" + who.actsFor;
  const right = (
    ledger: Ledger["Service"],
    who: Sender,
    action: "use" | "read" | "write",
    type: "Write" | "Delete",
    room: Room = ROOM,
  ) => {
    const plain = { use: "user", read: "reader", write: "writer" }[action];
    const relation = Sender.guards.agent(who)
      ? "agent" + plain.charAt(0).toUpperCase() + plain.slice(1)
      : plain;
    return write(ledger, Permissions.STREAM, type, {
      object: "room:" + room,
      relation,
      subject: subject(who),
    });
  };
  for (const room of Object.values(rooms)) {
    yield* write(store.ledger, "os/tree", "changed", {
      _tag: "added",
      parent: "public",
      entry: { kind: "room", id: room, name: room },
      access: "own",
    });
    yield* write(store.ledger, Permissions.STREAM, "First", {
      object: "room:" + room,
      relation: "owner",
      subject: "human:ada",
    });
    for (const who of [owner, asker, other, agent])
      for (const action of ["use", "read", "write"] as const)
        yield* right(store.ledger, who, action, "Write", room);
  }
  return { owner, asker, other, agent, right, leave };
});

type Actor = Parameters<typeof fact>[1];
const actor = (name: string): Actor => ({
  name: Process.Name.make(name),
  id: Process.Id.make(crypto.randomUUID()),
  pid: Process.Pid.make(crypto.randomUUID()),
});
const ROOM_FLOW = "rooms/" + Schema.encodeSync(Schema.StringFromHex)(ROOM);

const Asked = Schema.Struct({ id: Schema.String, reference: Schema.String });

/** One message in a planner step's inbox: who sent it, and what it says. */
interface Mail {
  readonly id: Program.DeliveryId;
  readonly job: Job;
  readonly step: Actor;
  readonly sender: Command;
  readonly request: ReturnType<typeof request>;
  readonly message: Schema.Json;
  /** The use that waits for the answer. A repeat of the message is the same use. */
  readonly token: string;
}
interface Job {
  readonly owner: Actor;
  readonly helper: Actor;
  readonly step: Actor;
  readonly worker: Actor;
  readonly work: string;
  readonly by: Command;
}

/** The writes and calls of one planning turn whose plan has two parts, in the order they happen. A law stops the host right after one. */
export const points = [
  "pinned",
  "session",
  "issue",
  "asked",
  "job",
  "send",
  "answered",
  "planned",
  "part",
  "part again",
  "recordPlan",
  "told",
] as const;
type Point = (typeof points)[number];

/** The planner's side: it takes a prompt, asks to be paid, and says what the law gave it. The host can only ask, send and read. */
const scribe = (
  book: Ledger["Service"],
  turns: () => ReturnType<typeof PaidTurns.make>,
  ledger: () => Ledger["Service"],
  owner: Command,
) => {
  const state = {
    /** What the next turn that runs says at its end. Nothing yet: it goes on running. */
    says: undefined as Exclude<Said, undefined> | undefined,
    /** The private book is not in reach. */
    away: false,
    /** Whoever asked, or the agent, may not read what was said. */
    barred: false,
    /** The computer that asks to be paid. */
    owner,
    /** The turn is lost on the agent's side after its yes, and comes back as a refusal. */
    loses: false,
  };
  const row = <A>(stream: string, reference: string, schema: Schema.Codec<A, Schema.Json>) =>
    Effect.map(
      book.transaction((tx) => tx.get(stream, EntryId.make(reference))),
      Option.map(({ body }) => Schema.decodeUnknownSync(schema)(body)),
    ).pipe(Effect.orDie, Effect.map(Option.getOrUndefined));
  const put = (stream: string, reference: string, body: Schema.Json) =>
    Effect.orDie(book.append(stream, EntryId.make(reference), { type: stream, body }));
  const reach = Effect.suspend(() =>
    state.away
      ? new AgentsUnavailable({ reason: new StorageFailed({ cause: Redacted.make("away") }) })
      : Effect.void,
  );
  const issue = Effect.fnUntraced(function* (origin: Agent.Origin, prompt: Agent.PrivateRequest) {
    yield* reach;
    const reference = crypto.randomUUID();
    yield* put("issued", reference, JSON.parse(JSON.stringify({ origin, prompt })));
    return { reference };
  });
  const send = Effect.fnUntraced(function* (_session: unknown, reference: string) {
    yield* reach;
    yield* put("sent", reference, {});
  });
  const said = Effect.fnUntraced(function* (reference: string) {
    yield* reach;
    if (!(yield* row("issued", reference, Schema.Json))) return yield* new NoSession();
    const end = (yield* row("said", reference, Schema.Json)) as unknown as Said;
    if (end?.how === "ended" && state.barred) return yield* new NoSession();
    return end;
  });
  /** One look at every prompt that was sent. Each asks to be paid once more, as a waiting turn does. */
  const step = Effect.gen(function* () {
    for (const { id: reference } of yield* readAll(book, "sent")) {
      if (yield* row("said", reference, Schema.Json)) continue;
      if (state.says?.how === "refused") {
        yield* put("said", reference, { how: "refused" });
        continue;
      }
      const ids = { reference, turn: "turn:" + reference, attempt: reference };
      const attempt = { ...ids, attempt: reference.replace(/^./u, (c) => (c === "0" ? "1" : "0")) };
      const { owner } = state;
      const pay = <A, E>(use: Effect.Effect<A, E, Ledger>) =>
        Effect.provideService(use, Ledger, ledger());
      const decision = yield* pay(turns().admit(owner, attempt));
      if (decision._tag === "wait") continue;
      if (decision._tag === "no") {
        yield* put("said", reference, { how: "refused" });
        continue;
      }
      yield* put("ran", reference, {});
      if (state.loses) {
        yield* pay(turns().record(owner, { _tag: "unknown", ...attempt }));
        yield* put("said", reference, { how: "refused" });
        continue;
      }
      const { says } = state;
      if (!says) continue;
      const end = says.how === "ended" ? { reason: says.reason } : {};
      yield* pay(turns().record(owner, { _tag: says.how, ...attempt, ...end }));
      const cost = { amount: 0.5, currency: "USD" };
      yield* pay(turns().record(owner, { _tag: "cost", ...attempt, count: 0, cost }));
      yield* put("said", reference, JSON.parse(JSON.stringify(says)));
    }
  });
  return { state, issue, send, said, step };
};

/** What a law chooses about one project. */
interface Given {
  readonly dollars?: number;
  /** Opens the project's Ledger and the private book. In memory both outlive a crash by themselves. */
  readonly open?: Effect.Effect<
    { readonly store: Store; readonly book: Ledger["Service"] },
    unknown,
    Scope.Scope
  >;
  readonly part?: number;
  /** The room its ticket is filed in. */
  readonly filed?: Room;
  readonly source?: Pick<Effect.Success<typeof sources>, "git" | "branches" | "move"> & {
    readonly commits: readonly [CommitId, ...CommitId[]];
  };
}
const inMemory = Effect.gen(function* () {
  return { store: yield* memory, book: yield* Ledger.pipe(Effect.provide(Memory.layer())) };
});

/** Closes everything one case opened, as the end of its test would. */
export const play = <A, E, R>(use: Effect.Effect<A, E, R>) =>
  use.pipe(Effect.scoped, Effect.provide(Digest.layerWebCrypto));

export const scene = Effect.fnUntraced(function* ({
  dollars = 20,
  open,
  part = 60,
  filed = ROOM,
  source: given,
}: Given = {}) {
  const lasting = open ? undefined : yield* inMemory;
  const opening = open ?? Effect.succeed(lasting!);
  const env = yield* origins(false);
  const source = given ?? (yield* sources);
  yield* source.move(source.commits[0]);
  const root = actor("root");
  const flow = actor(ROOM_FLOW);
  const mail = new Map<string, Mail>();
  /** Every answer that reached a step, in order. */
  const told: { readonly id: string; readonly outcome: Outcome }[] = [];
  const law = {
    /** Processes that ended. */
    gone: new Set<string>(),
    /** How often the host asked who may hear an answer. */
    looks: 0,
    /** The role briefs in the build that the next life runs. */
    briefs,
    inputs: { settings: "s1", harness: "claude", model: "opus", effort: "high" },
    /** How many of the project's own reads fail before one answers. */
    away: 0,
    noAgent: false,
    /** Git answers no read of a file. */
    gitAway: false,
    /** The repository answers, and has the starting commit no more. */
    commitGone: false,
    /** What the host says of the target branch instead of its commit. */
    head: undefined as undefined | "missing" | "refused" | "down",
    /** How many times the project cannot be asked for a paid turn. */
    payAway: 0,
    /** What happens right after a point, while the host goes on. Each happens once. */
    after: new Map<string, Effect.Effect<unknown, unknown>>(),
  };
  const git = Repository.of({
    ...source.git,
    readFile: (...asked) =>
      law.gitAway
        ? Effect.fail(new TimedOut({ after: Duration.seconds(1) }))
        : law.commitGone
          ? Effect.fail(new NoSuchCommit({ id: asked[0] }))
          : source.git.readFile(...asked),
  });
  const branches = BranchHosts.of({
    ...source.branches,
    head: (...asked) =>
      Effect.suspend(() => {
        if (law.head === "missing") return Effect.succeedNone;
        if (law.head === "refused")
          return Effect.fail(new Errors.HostRefused({ reason: "denied" }));
        if (law.head === "down") return Effect.fail(new Errors.HostUnavailable({}));
        return source.branches.head(...asked);
      }),
  });
  let people: Effect.Success<ReturnType<typeof settle>>;
  let serial = 0;

  /** One life of the project's computer. A crash ends it at once, and the next life has only what the two Ledgers hold. */
  const life = Effect.fnUntraced(function* (stop?: Point) {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const { store, book } = yield* Scope.provide(Effect.orDie(opening), scope);
    people ??= yield* settle(store);
    const { owner, asker, agent } = people;
    const passed: string[] = [];
    let isDown = false;
    /** The host goes no further than this once the law's point is behind it. */
    const pass = (point: string) =>
      Effect.suspend(() => {
        const at = passed.includes(point) ? point + " again" : point;
        passed.push(at);
        const change = law.after.get(at);
        law.after.delete(at);
        if (at !== stop) return change ? Effect.asVoid(Effect.orDie(change)) : Effect.void;
        isDown = true;
        return Effect.never;
      });
    const ledger = Ledger.of({
      ...store.ledger,
      transaction: (step) =>
        Effect.suspend(() => {
          let written: string | undefined;
          return Effect.tap(
            store.ledger.transaction((tx) =>
              step({
                ...tx,
                append: (stream, id, entry) => {
                  const before = tx.head(stream).revision;
                  const placed = tx.append(stream, id, entry);
                  if (tx.head(stream).revision !== before) written = entry.type;
                  return placed;
                },
              }),
            ),
            () => (written ? pass(written) : Effect.void),
          );
        }),
    });
    const turns = PaidTurns.make(
      { project, computer: env.origin.computer, root: root.id },
      turnHosts(store.host, dollars),
    );
    const planner = scribe(
      book,
      () => turns,
      () => store.ledger,
      owner,
    );
    const doorOf = (sender: Command) => SendDoor.bound(project, env.origin.computer, [sender]);
    const canUse = (sender: Command) =>
      store.ledger
        .transaction((tx) => ({
          ok: Result.isSuccess(
            Result.flatMap(doorOf(sender)(tx), ({ gate }) => gate.check(ROOM, "use")),
          ),
        }))
        .pipe(
          Effect.orDie,
          Effect.map(({ ok }) => ok),
        );
    const mine = Effect.fnUntraced(function* (id: string) {
      const letter = mail.get(id);
      if (!letter || letter.step.id !== (yield* ProcessLedger.Recipient))
        return yield* new SendFailed({ reason: "denied" });
      return letter;
    });
    const lettersOf = (id: string) =>
      Effect.flatMap(mine(id), (letter) =>
        law.gone.has(letter.step.id)
          ? Effect.fail(new SendFailed({ reason: "denied" }))
          : Effect.succeed(letter),
      );
    const bound = ({ step, sender, id }: Mail) => ({
      project,
      computer: env.origin.computer,
      room: ROOM,
      senders: [sender] as const,
      name: step.name,
      id: step.id,
      program: PLAN_WORK,
      version: VERSION,
      request: EntryId.make(id),
    });
    const desk: Desk = {
      ledger,
      asker: Effect.fnUntraced(function* (id) {
        law.looks++;
        const letter = yield* Effect.option(mine(id));
        if (Option.isNone(letter) || law.gone.has(letter.value.step.id))
          return { _tag: "Gone" } as const;
        const { step, sender, message, request } = letter.value;
        const from = {
          project,
          computer: env.origin.computer,
          room: ROOM,
          recipient: step.id,
          writer: VERSION,
          sentAt: 7,
          request,
          senders: [sender] as const,
          name: step.name,
        };
        return { _tag: (yield* canUse(sender)) ? "Live" : "Lost", message, from } as const;
      }),
      jobOf: ([, , id]) => Effect.map(lettersOf(id), ({ job }) => job.owner.id),
      turns: {
        ask: ([, , id], input) =>
          Effect.flatMap(lettersOf(id), (letter) =>
            law.payAway-- > 0
              ? Effect.fail(new TurnRefused({ reason: "unavailable" }))
              : Effect.provideService(turns.ask(bound(letter), input), Ledger, ledger),
          ),
        status: ([, , id], reference) =>
          Effect.flatMap(lettersOf(id), (letter) =>
            Effect.provideService(turns.status(bound(letter), reference), Ledger, ledger),
          ),
      },
      bind: Effect.fnUntraced(function* (_name, _version, id) {
        const { sender, step } = yield* lettersOf(id);
        if (!(yield* canUse(sender))) return yield* new SendFailed({ reason: "denied" });
        return {
          recipient: step.id,
          senders: [sender] as const,
          answer: (_token: string, reply: Schema.Json) =>
            Effect.gen(function* () {
              const { data } = Schema.decodeUnknownSync(
                Schema.Struct({ _tag: Schema.Literal("@prepared"), data: work.prepared.answer }),
              )(reply);
              if (data.result._tag === "success")
                told.push({ id: data.result.value.request, outcome: data.result.value.outcome });
              yield* pass("told");
              return true;
            }),
        };
      }),
    };
    const near = <A, E>(answer: Effect.Effect<A, E>) =>
      Effect.suspend(() =>
        law.away-- > 0
          ? Effect.fail(new SendFailed({ reason: "unavailable" }) as unknown as E)
          : answer,
      );
    const planners: Planners = {
      find: (by) =>
        law.noAgent || by.name !== agent.name
          ? Effect.fail(new NoPlanner())
          : near(Effect.succeed({ agent, origin: { start: START, caller: "signed" } })),
      issue: (...args) => Effect.tap(planner.issue(...args), () => pass("issue")),
      send: (...args) => Effect.tap(planner.send(...args), () => pass("send")),
      said: (reference) =>
        Effect.tap(planner.said(reference), (end) => (end ? pass("said") : Effect.void)),
    };
    const services = yield* plannerHost(
      desk,
      { name: PLAN_WORK, version: VERSION },
      {
        tracker: store.host,
        target,
        planners,
        inputs: () => near(Effect.succeed(law.inputs)),
        briefs: law.briefs,
        settings: { bytes: 400, part, choices: 5, files: 5, poll: Duration.seconds(1) },
      },
    ).pipe(
      Scope.provide(scope),
      Effect.provideService(BranchHosts, branches),
      Effect.provideService(Repository, git),
      Effect.provide(Digest.layerWebCrypto),
    );
    const { ledger: raw } = store;
    const by = (sender: Command) => ({
      ...env.origin,
      room: ROOM,
      senders: [sender] as const,
      writer: VERSION,
    });
    const tickets = connectCriteria(env, store, { ...by(asker), room: filed });
    const shelf = operations(env, store, by(asker));
    const post = (job: Job, sender: Command, message: Schema.Json, local = "m" + ++serial) => {
      const letter: Mail = {
        id: Program.DeliveryId.make(idFor(request(local, job.helper.id))),
        job,
        step: job.worker,
        sender,
        request: request(local, job.helper.id),
        message,
        token: crypto.randomUUID(),
      };
      mail.set(letter.id, letter);
      return letter;
    };
    const as = <A, E, R>(letter: Mail, use: Effect.Effect<A, E, R>) =>
      Effect.provideService(use, ProcessLedger.Recipient, letter.step.id);
    const given = (letter: Mail, ticket: number, name = "scribe") => ({
      id: letter.id,
      metadata: {},
      args: { ticket, by: Schema.decodeUnknownSync(Program.ActorName)({ name }) },
    });
    /** A person starts `plan` in the room: the script, its steps, and the planner's own step. */
    const start = Effect.fnUntraced(function* (sender: Command = asker): Effect.fn.Return<Job> {
      const launch = Effect.fnUntraced(function* (
        who: Actor,
        parent: Actor,
        program: string,
        args?: Schema.Json,
      ) {
        const common = {
          process: who.name,
          id: who.id,
          place: env.origin.computer,
          program,
          journal: who.name + "#" + who.id,
          parent: { id: parent.id, pid: parent.pid, process: parent.name },
        };
        yield* fact(raw, who, {
          ...common,
          _tag: "starting",
          version: VERSION,
          room: ROOM,
          shutdown: 1,
          request: JSON.stringify([parent.id, who.id]),
          ...(args ? { args } : { role: "flow" }),
        });
        yield* fact(raw, who, { ...common, _tag: "started", pid: who.pid });
        return who;
      }, Effect.orDie);
      if (!(yield* Effect.orDie(readAll(raw, ProcessLedger.streamOf(flow.name)))).length)
        yield* launch(flow, root, "/bin/flow");
      const top = actor("steps/" + flow.id + "/" + ++serial);
      yield* launch(top, flow, "/packs/fabrika/plan");
      const send = request("start-" + serial);
      const to = { name: flow.name, id: flow.id, computer: env.origin.computer, room: ROOM };
      yield* raw
        .append("os/steps", idFor(send), {
          type: "decision",
          body: {
            to,
            send,
            entry: idFor(send),
            senders: [sender],
            result: { _tag: "started", to: { ...to, name: top.name, id: top.id } },
          },
          metadata: { identity: { _tag: "stamped", senders: [sender] } },
        })
        .pipe(Effect.orDie);
      const helper = yield* launch(
        actor("flow/" + top.id + "/0"),
        top,
        "/packs/fabrika/work/pickup",
      );
      const step = yield* launch(
        actor("flow/" + helper.id + "/0"),
        helper,
        "/packs/fabrika/work/reserve",
        { work: "land" },
      );
      const script = yield* launch(actor("flow/" + top.id + "/1"), top, "/packs/fabrika/work/plan");
      const worker = yield* launch(actor("flow/" + script.id + "/0"), script, PLAN_WORK, {
        ticket: 1,
        by: { name: "scribe" },
      });
      return { owner: top, helper, step, worker, work: "land", by: sender };
    });
    const { Check, Prepare, Answer } = work;
    const tokenOf = ({ token: id }: Mail) =>
      Schema.decodeUnknownSync(work.prepared.token)({ tool: "plan_work.prepare", id });
    const call = {
      check: (letter: Mail, brief: Brief) =>
        as(letter, Context.get(services, Check).call({ ...given(letter, brief.ticket), brief })),
      prepare: (letter: Mail, brief: Brief, name?: string) =>
        as(
          letter,
          Context.get(services, Prepare).call({
            ...given(letter, brief.ticket, name),
            brief,
            token: tokenOf(letter),
          }),
        ),
      answer: (letter: Mail, question: string, choice: string) =>
        as(
          letter,
          Context.get(services, Answer).call({
            ...given(letter, 1),
            question: Program.DeliveryId.make(question),
            choice,
          }),
        ),
    };
    const encoded = (brief: Brief) =>
      Schema.decodeUnknownSync(Schema.Json)(JSON.parse(JSON.stringify(brief)));
    /** An earlier paid turn of the same job, on other work: how it went decides whether the next one waits. */
    const earlier = Effect.fnUntraced(function* (
      job: Job,
      went: {
        readonly costs?: readonly (string | null)[];
        readonly _tag: "ended" | "unknown" | "open";
      },
    ) {
      const reserved = yield* shelf.current(1);
      const reference = crypto.randomUUID();
      const attempt = { reference, turn: "earlier-" + ++serial, attempt: crypto.randomUUID() };
      const asked = {
        reference,
        agent,
        work: JSON.stringify({ ticket: 1, kind: job.work }),
        reservation: reserved!.version,
        about: JSON.stringify({ ticket: 1, revision: 1, roleBrief: versionOf(texts.planner) }),
      };
      const pay = <A, E>(use: Effect.Effect<A, E, Ledger>) =>
        Effect.provideService(use, Ledger, raw);
      yield* pay(turns.ask(bound(post(job, job.by, null)), asked));
      expect(yield* pay(turns.admit(owner, attempt))).toEqual({ _tag: "yes" });
      if (went._tag === "open") return;
      const reason = went._tag === "ended" ? { reason: "end_turn" } : {};
      yield* pay(turns.record(owner, { _tag: went._tag, ...attempt, ...reason }));
      for (const [count, currency] of (went.costs ?? []).entries())
        yield* pay(
          turns.record(owner, {
            _tag: "cost",
            ...attempt,
            count,
            cost: currency === null ? null : { amount: 0.5, currency },
          }),
        );
    });
    /** A saved request that nobody has acted on yet. */
    const asking = (job: Job, brief: Brief, kind: "check" | "prepare" = "prepare") =>
      post(job, job.by, { _tag: kind, data: { brief: encoded(brief) } });
    const check = (job: Job, brief: Brief, again = asking(job, brief, "check")) =>
      call.check(again, brief);
    /** Asks for a plan. The same letter comes again after a crash, as the program sends it. */
    const prepare = Effect.fnUntraced(function* (
      job: Job,
      brief: Brief,
      again?: Mail,
      name?: string,
    ) {
      const letter = again ?? asking(job, brief);
      yield* call.prepare(letter, brief, name);
      return letter;
    });
    const answer = Effect.fnUntraced(function* (
      job: Job,
      question: string,
      choice: string,
      sender = job.by,
      again?: Mail,
    ) {
      const letter = again ?? post(job, sender, { _tag: "answer", data: { choice } });
      return { letter, answer: yield* call.answer(letter, question, choice) };
    });
    /** Time goes on, look by look, until the law has seen enough. Digests are real promises, so each look gives them a moment. */
    const until = Effect.fnUntraced(function* (seen: () => boolean, looks = 60) {
      for (let n = 0; n < looks && !seen() && !isDown; n++) {
        yield* planner.step;
        for (let tick = 0; tick < 4 && !seen() && !isDown; tick++) {
          yield* TestClock.withLive(Effect.sleep("1 millis"));
          yield* TestClock.adjust(tick ? 0 : "1 second");
        }
      }
      return seen();
    });
    const outcome = (letter: Mail) => told.findLast(({ id }) => id === letter.id)?.outcome;
    const finish = (letter: Mail) =>
      Effect.andThen(
        until(() => outcome(letter) !== undefined),
        Effect.sync(() => outcome(letter)),
      );
    const crash = Scope.close(scope, Exit.void);
    const rows = <A extends string>(tag: A) =>
      Effect.map(Effect.orDie(readAll(raw, "plans/" + project)), (all) =>
        all.filter(({ type }) => type === tag).map(({ body }) => body),
      );
    /** What anybody could count: turns asked for, prompts sent, prompts that ran, and plans on the ticket. */
    const counts = Effect.gen(function* () {
      const asked = (yield* readAll(raw, "os/turns")).filter(({ type }) => type === "job");
      return {
        turns: asked.length,
        messages: (yield* readAll(book, "sent")).length,
        ran: (yield* readAll(book, "ran")).length,
        parts: (yield* rows("part")).length,
        plans: (yield* tickets.rows).filter(({ type }) => type === "recordPlan").length,
      };
    }).pipe(Effect.orDie);
    /** Everything the project holds and says, for a law that looks for private words. */
    const everything = Effect.gen(function* () {
      const all: unknown[] = [...told];
      for (const stream of yield* Stream.runCollect(raw.streams("")))
        all.push(...(yield* readAll(raw, stream)));
      return JSON.stringify(all);
    }).pipe(Effect.orDie);
    /** What each paid turn was asked for, oldest first. */
    const abouts = Effect.map(Effect.orDie(readAll(raw, "os/turns")), (all) =>
      all
        .filter(({ type }) => type === "job")
        .map(({ body }) => JSON.parse((body as { readonly about: string }).about) as unknown),
    );
    /** Why the letter's turn does not run yet, in the project's own words. */
    const standing = Effect.fnUntraced(function* (letter: Mail) {
      const asked = Schema.decodeUnknownSync(Schema.Array(Asked))(yield* rows("asked"));
      const mine = asked.find(({ id }) => id === letter.id);
      return yield* turns
        .status({ room: ROOM, senders: [asker] }, mine?.reference ?? "none")
        .pipe(Effect.provideService(Ledger, raw));
    });
    /** The kinds of rows about the files and the role briefs of its sessions. */
    const held = Effect.map(Effect.orDie(readAll(raw, "session-files/" + project)), (all) =>
      all.map(({ type }) => type),
    );
    const sessions = Effect.map(Effect.orDie(readAll(raw, "session-files/" + project)), (all) =>
      all.filter(({ type }) => type === "session").map(({ body }) => body),
    );
    /** The private prompts that were sent, oldest first. */
    const prompts = Effect.gen(function* () {
      const issued = yield* readAll(book, "issued");
      return (yield* readAll(book, "sent")).map(
        ({ id }) =>
          JSON.parse(JSON.stringify(issued.find((row) => row.id === id)?.body)).prompt
            .text as string,
      );
    }).pipe(Effect.orDie);
    /** The outermost job ends for good, as when a person stops it. Its steps may not know yet. */
    const end = (job: Job) =>
      fact(raw, job.owner, { _tag: "exited", pid: job.owner.pid, reason: { _tag: "killed" } });
    /** The planner's own step is told to stop. The job still holds its ticket. */
    const halt = ({ worker }: Job) =>
      fact(raw, worker, {
        _tag: "stopping",
        process: worker.name,
        id: worker.id,
        operation: "stop",
      });
    /** A person pauses the planner's own step, or lets it go on. */
    const control = Effect.fnUntraced(function* (job: Job, action: "pause" | "resume") {
      const { name, id } = job.worker;
      const senders = [owner];
      const { issuer, local } = request(action + id);
      const key = EntryId.make(issuer + ":" + local);
      const { computer } = env.origin;
      const to = { name, id, room: ROOM, computer };
      const asked = { _tag: action, local, name, to };
      const claim = { issuer, project, computer, senders, request: asked };
      const policy = {
        room: ROOM,
        project: "allow",
        everyone: "neutral",
        roles: [],
        individuals: [],
      };
      const metadata = { writer: { _tag: "runner" }, identity: { _tag: "stamped", senders } };
      const prior = action === "pause" ? null : issuer + ":pause" + id;
      const body = { claim, policy, prior };
      const { revision, position } = yield* raw.append("os/pauses", key, {
        type: action,
        body,
        metadata,
      });
      const decision = { _tag: "accepted", entry: key, revision, position };
      yield* raw.append("os/controls", key, {
        type: "pause",
        body: { claim, policy, decision },
        metadata,
      });
    }, Effect.orDie);
    return {
      store,
      book,
      halt,
      control,
      planner,
      earlier,
      tickets,
      slot: shelf.current,
      /** The step `pickup` ran: the job holds the ticket's work from here. */
      hold: (job: Job, brief: Brief) =>
        shelf.take(
          "take-" + job.helper.id,
          {
            ...job,
            assignment: job.step,
            other: job.step,
            restart: () => Effect.die("no restart"),
          },
          brief,
        ),
      assign: (local: string) =>
        shelf.edit(local, { _tag: "assign", ticket: 1, expected: empty, assignee: member }),
      start,
      asking,
      check,
      prepare,
      answer,
      until,
      outcome,
      finish,
      crash,
      rows,
      counts,
      everything,
      abouts,
      standing,
      held,
      sessions,
      prompts,
      end,
      passed,
      ledger: raw,
      /** The files and the role briefs of its sessions, for a law that asks no job. */
      files: store.host.files({ project, jobOf: () => Effect.die("no job") }),
      right: (
        who: Sender,
        action: "use" | "read" | "write",
        type: "Write" | "Delete",
        room: Room = ROOM,
      ) => Effect.orDie(people.right(raw, who, action, type, room)),
      isDown: () => isDown,
    };
  });
  /** The first life, with one ticket and one job that holds it. */
  const begin = Effect.fnUntraced(function* (stop?: Point) {
    const at = yield* life(stop);
    yield* at.tickets.fileTicket(request("file"), help);
    const brief = yield* at.tickets.brief(1);
    const job = yield* at.start();
    expect(yield* at.hold(job, brief)).toMatchObject({ _tag: "held" });
    return { at, job, brief };
  });
  return {
    life,
    begin,
    law,
    told,
    source,
    people: () => people,
    move: (to: CommitId) => source.move(to),
  };
});
export type Life = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof scene>>["life"]>>;

/** What one path of a drawn commit holds. */
export const Holds = Schema.Literals([
  "file",
  "empty",
  "large",
  "folder",
  "link",
  "below a link",
  "nothing",
]);
export type Holds = typeof Holds.Type;
/** The files that make each path hold what was drawn, by their own bytes. */
export const contents = (paths: readonly { path: string; holds: Holds }[], words: string) => {
  const files = new Map<string, { mode: "100644" | "120000"; content: Uint8Array }>();
  const bytes = (text: string) => new TextEncoder().encode(text);
  for (const { path, holds } of paths) {
    const file = (at: string, text: string) =>
      files.set(at, { mode: "100644", content: bytes(text) });
    if (holds === "file") file(path, words + path);
    if (holds === "empty") file(path, "");
    if (holds === "large") file(path, "x".repeat(gitSettings.limits.blob + 1));
    if (holds === "folder") file(path + "/inside.ts", words);
    if (holds === "link") files.set(path, { mode: "120000", content: bytes("elsewhere") });
    // The path itself ends in a name below the link.
    if (holds === "below a link")
      files.set(path.slice(0, path.lastIndexOf("/")), {
        mode: "120000",
        content: bytes("elsewhere"),
      });
  }
  return files;
};
/** A repository in memory with one commit for each set of files. */
export const drawn = Effect.fnUntraced(function* (
  each: readonly [ReturnType<typeof contents>, ...ReturnType<typeof contents>[]],
) {
  const context = yield* Layer.build(Git.layer(Git.empty, gitSettings)).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );
  const repository = Context.get(context, Repository);
  const store = Context.get(context, Git.MemoryStore);
  const commits: CommitId[] = [];
  for (const [n, files] of each.entries()) {
    const typed = new Map([...files].map(([path, file]) => [Path.make(path), file]));
    const made = yield* Git.tree(yield* store.get, typed).pipe(
      Effect.provide(Digest.layerWebCrypto),
    );
    yield* store.set(made.store);
    const at = { seconds: n + 1, offset: "+0000" } as const;
    const author = new Signature({ name: "seed", email: "seed@local.invalid", at });
    const { id } = yield* repository.writeCommit({
      tree: made.id,
      parents: [],
      message: "commit " + n,
      author,
    });
    commits.push(id);
  }
  return sourceOf(repository, commits as [CommitId, ...CommitId[]]);
});
/** Commits of one repository, and its main branch, which moves when a law says so. */
export const sourceOf = (
  git: Repository["Service"],
  commits: readonly [CommitId, ...CommitId[]],
) => {
  let from = Option.none<CommitId>();
  return {
    git,
    commits,
    branches: BranchHosts.local(target.repository, git, Effect.never),
    move: (to: CommitId) =>
      Effect.tap(git.moveRef({ ref: toRef(target.branch), from, to }), () =>
        Effect.sync(() => {
          from = Option.some(to);
        }),
      ),
  };
};
