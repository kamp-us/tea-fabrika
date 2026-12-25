import * as Hidden from "@kalfa/diagnostics/Hidden";
import { ProjectId, Sender } from "@kalfa/identity";
import { STREAM } from "@kalfa/identity/ledger";
import {
  AnswerRequest,
  ControlFailed,
  type RoomDoor,
  StartRefused,
  TreeRefused,
} from "@kalfa/kernel";
import {
  child,
  type Entry,
  EntryId,
  EntryName,
  type Ledger,
  Position,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  type Array as ReadonlyArrays,
  Context,
  Data,
  Effect,
  Equal,
  Option,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";

import { Reader, readersOf, takesFrom } from "./Access.ts";
import { pathOf } from "./AccessSetup.ts";
import { arrival, looked, plain, say, type Verdict } from "./Answer.ts";
import { lend, standingOf } from "./Bindings.ts";
import type { Reading } from "./BorrowedLines.ts";
import { ConnectionFailed } from "./ConnectionFailed.ts";
import { controls } from "./Control.ts";
import { fabsh, type Fabsh, type Request, type Work } from "./Fabsh.ts";
import { followOn } from "./Follow.ts";
import { Boundary, labelOf } from "./FollowLedger.ts";
import { oversize } from "./MessageSize.ts";
import { ownOutcomes } from "./Notices.ts";
import { waiting as held, pauses } from "./Pause.ts";
import type { PostClient } from "./Posts.ts";
import { programOf } from "./ProgramRights.ts";
import { Input } from "./programs/Flow.ts";
import { type Read, access, proof, reader } from "./Read.ts";
import { inspection } from "./Requests.ts";
import type { Rooms } from "./RoomFlow.ts";
import { contractOf } from "./Script.ts";
import { aliasOf, type Mark, markOf, Origin, type ScriptAction } from "./ScriptDecision.ts";
import { namedWake, ScriptHost, wake } from "./ScriptRunner.ts";
import { type Notice, outcomeOf, sentence, type SendResult } from "./SendResult.ts";
export { ScriptHost };
import type { Rooming } from "./RoomTurn.ts";
import { startReader } from "./ScriptStarts.ts";
import { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";
import { watcher } from "./Watcher.ts";
import { isMention, projectOf, stamped } from "./Writers.ts";

export { standingOf } from "./Bindings.ts";

const stream = "os/sends";
const waiting = "os/pending";
/** The messages a job set aside because their sender may not use it, each by its receipt. */
export const refusals = "os/refusals";
const { to: To, send: Send } = ProcessLedger.Addressed.fields;
export type Send = typeof Send.Type;
const Recipient = Schema.Struct({ name: Process.Name, id: Process.Id });
// An unsuccessful first name lookup has no registration. It can never gain one on a retry.
const Destination = Schema.Struct({
  ...To.fields,
  id: Schema.optionalKey(Process.Id),
  room: Schema.optionalKey(Schema.NonEmptyString),
});
type Destination = typeof Destination.Type;
export const receipt = {
  stream: Schema.NonEmptyString,
  entry: EntryId,
  revision: Revision,
  position: Position,
};
export const Decision = Schema.TaggedUnion({
  accepted: receipt,
  refused: { reason: Schema.Literals(["NoProcess", "denied", "invalid"]) },
});
type Decision = typeof Decision.Type;
type Outcome = Decision | { readonly _tag: "pending" };
type Attempt = Decision | { readonly _tag: "pending"; readonly after?: Revision };
const pending = { _tag: "pending" } as const;
const Claim = Schema.Struct({
  send: Send,
  project: ProjectId,
  home: Process.Place,
  requester: Reader,
  senders: Schema.NonEmptyArray(Reader),
  to: Destination,
  sourceHash: Schema.optionalKey(Schema.String),
  post: Schema.optionalKey(Schema.String),
  /** The step this message waited for behind a question, or goes to as an answer, and what it came from. */
  held: Schema.optionalKey(Schema.Struct({ step: Schema.String, ...Origin.fields })),
  fingerprint: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
});
type Claim = typeof Claim.Type;
const Saved = Schema.Struct({
  ...Claim.fields,
  decision: Decision,
  source: Schema.optionalKey(Schema.String),
});
type Saved = typeof Saved.Type;
/** What a room's own host asks of its flow. */
const ask = Input.cases.look.make({});
/** Each form of the message that holds nothing. A program gets it from whoever starts it, and from its host when there is news. */
const wakes = [wake, namedWake];
/**
 * Whether this is the message by which a host tells a waiting job that it has news. It goes out in the name of the person behind the job, who
 * neither sent it nor hears of it. A room's flow is told the same way. Its id proves nothing, since a sender chooses that. Only a job's own host sends as the job to the job itself.
 */
export const isWakeUp = ({
  saved,
  message,
}: Pick<Evidence, "saved"> & { readonly message?: Schema.Json | undefined }) =>
  saved.send.issuer === saved.to.id &&
  (message === undefined || [...wakes, ask].some((own) => Equal.equals(message, own)));
export const permitted = (
  tx: Transaction,
  { saved, message }: Evidence,
  requester: Saved["requester"],
) =>
  saved.post === undefined &&
  !isMention(message) &&
  !isWakeUp({ saved, message }) &&
  Option.isNone(tx.get("os/post-mentions", keyOf(saved.send))) &&
  (Equal.equals(saved.requester, requester) ||
    (saved.decision._tag === "refused" && saved.senders.some((s) => Equal.equals(s, requester))));
type Visible = Pick<Saved, "send" | "to" | "decision"> & { readonly outcome?: SendResult };
export const readSaved = Schema.decodeUnknownSync(Saved, strict);
const readClaim = Schema.decodeUnknownSync(Claim, strict);
export const readAddress = Schema.decodeUnknownSync(ProcessLedger.Addressed, strict);
const readableAddress = Schema.decodeUnknownOption(ProcessLedger.Addressed, strict);
export const stamp = Schema.decodeUnknownOption(
  Schema.TaggedStruct("stamped", { senders: Schema.NonEmptyArray(Sender) }),
  strict,
);
export const keyOf = ({ issuer, local }: Send) =>
  child(EntryName.make(issuer), EntryId.make(local));
/** Whether a post reserved this send for a name in it. A post from before intents were saved has its links alone. */
const isOfPost = (tx: Transaction, key: EntryId) =>
  ["os/post-intents", "os/post-mentions"].some((stream) => Option.isSome(tx.get(stream, key)));
type Computer = {
  readonly project: ProjectId;
  readonly place: typeof Process.Place.Type;
  /** The most bytes one message may hold as saved. */
  readonly messageBytes?: number;
};
type Chain = ReadonlyArrays.NonEmptyReadonlyArray<Sender>;
/** Who a send is from: the people of a stamped chain, or one of the project's own programs with nobody behind it. */
type Behind = Chain | typeof Reader.cases.program.Type;
type Job = Pick<typeof To.Type, "name" | "id">;

export class SendFailed extends Schema.TaggedError<SendFailed>()("SendFailed", {
  reason: Schema.Literals([
    "unauthenticated",
    "invalid",
    "conflict",
    "unavailable",
    "denied",
    "too-large",
  ]),
  /** What the sender reads, when the reason alone does not say it. */
  explanation: Schema.optional(Schema.String),
  connection: Schema.optional(ConnectionFailed),
  cause: Schema.optional(Hidden.Cause),
}) {}
export const failure = (reason: SendFailed["reason"], cause?: unknown) =>
  new SendFailed({ reason, cause: Redacted.make(cause) });
export const tooLarge = (explanation: string) =>
  new SendFailed({ reason: "too-large", explanation });
const unavailable = (cause: unknown) => failure("unavailable", cause);
const invalid = (cause: unknown) => failure("invalid", cause);
export const authenticate = (
  tx: Transaction,
  door: SendDoor["Service"],
  computer: Computer,
  senders: Chain,
) =>
  Result.gen(function* () {
    const verified = yield* Result.mapError(door({ read: tx.read, head: tx.head }), (cause) =>
      failure(cause.reason === "unavailable" ? "unavailable" : "unauthenticated", cause),
    );
    if (
      verified.project !== computer.project ||
      verified.computer !== computer.place ||
      !Equal.equals(verified.senders, senders)
    )
      return yield* Result.fail(failure("unauthenticated"));
    return verified.gate;
  });

const encode = new TextEncoder();
export const canonical = (value: Schema.Json) =>
  JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
export const digest = (value: Schema.Json) =>
  Digest.Digest.use((d) => d.digestHex(Digest.sha256, encode.encode(canonical(value)))).pipe(
    Effect.provide(Digest.layerWebCrypto),
  );

export function evidence(tx: Pick<Transaction, "get">, row: Entry) {
  const saved = readSaved(row.body);
  const { send, to, senders, decision } = saved;
  if (
    row.type !== "decision" ||
    row.stream !== stream ||
    row.id !== keyOf(send) ||
    !Equal.equals(saved.requester, senders[0]) ||
    (to.room === undefined && !(decision._tag === "refused" && decision.reason === "NoProcess"))
  )
    throw new Error("invalid receipt");
  if (decision._tag === "refused") return { saved };
  const mail = Option.getOrThrow(tx.get(decision.stream, decision.entry));
  const body = readAddress(mail.body);
  if (
    mail.stream !== InboxLedger.streamOf(to.name) ||
    mail.stream !== decision.stream ||
    mail.type !== "addressed" ||
    mail.id !== decision.entry ||
    mail.revision !== decision.revision ||
    mail.position !== decision.position ||
    mail.position >= row.position ||
    !Equal.equals(body.send, send) ||
    !Equal.equals(body.to, to) ||
    !Equal.equals(body.senders, senders)
  )
    throw new Error("receipt does not match its inbox entry");
  return { saved, message: body.message };
}

type Evidence = ReturnType<typeof evidence>;

// Read both entries together. WebCrypto can then check that snapshot outside the synchronous Ledger step.
export const verify = Effect.fnUntraced(function* ({ saved, message }: Evidence) {
  if (message !== undefined) {
    const { decision: _decision, fingerprint, source, ...request } = saved;
    if ((source === undefined ? undefined : yield* digest(source)) !== request.sourceHash)
      return yield* unavailable(new Error("stored source does not match its receipt"));
    if ((yield* digest({ ...request, message })) !== fingerprint)
      return yield* unavailable(new Error("stored message does not match its receipt"));
  }
  return saved;
});

function append(
  tx: Transaction,
  stream: string,
  key: EntryId,
  type: string,
  body: Schema.Json,
  metadata: Program.Metadata = {},
) {
  const placed = tx.append(stream, key, { type, body, metadata });
  if (Result.isFailure(placed)) throw placed.failure;
  return placed.success;
}

const resolve = (tx: Transaction, name: typeof Process.Name.Type, id?: typeof Process.Id.Type) => {
  const read = ProcessLedger.registration(tx, name, id);
  if (Result.isFailure(read)) throw new Error(read.failure);
  return read.success;
};

/** The process a send is for, if it can take one. With `held`, also one that is out of restarts: it reads its inbox once a person restarts it. */
export function current(tx: Transaction, to: Destination, held = false) {
  const { holder, life, first } = resolve(tx, to.name);
  if (
    !Schema.is(To)(to) ||
    !holder ||
    holder.id !== to.id ||
    holder.room !== to.room ||
    holder.place !== to.computer ||
    !first ||
    life.started?.id !== to.id ||
    life.closing ||
    life.stopping ||
    (life.fate._tag === "gone" && !(held && ProcessLedger.isHeld(life)))
  )
    return undefined;
  return { holder, life, to };
}

/** The name of the script that started this step, by the step's own start. Its id comes from whoever says it sends. */
const scriptOf = (tx: Transaction, step: Partial<Job> & Pick<Job, "name">) => {
  const parent = resolve(tx, step.name, step.id).original?.parent;
  return parent && Process.Name.make(parent.process);
};

// A `step`, `route` or `private` send is work its sender already saved, so a refusal is saved too: a failure would offer it again.
/** Decide a typed line by the question that waits at its input. Undefined when none does, and the line is an ordinary send. */
type Typed<V> = (
  tx: Transaction,
  local: Program.DeliveryId,
  place: (from?: Mark["origin"]) => ReturnType<typeof decide>,
) => V | ReturnType<typeof decide> | undefined;
type Mode = "normal" | "answer" | "step" | "route" | "private";
/** A room asks who is behind a send in the transaction that admits it. */
type Routed = (tx: Transaction) => "route" | "private";

// A room reads its lines strictly, so a line with anything more is refused here.
const readLine = Schema.decodeUnknownOption(Input, strict);
/** The version each process of a line's `with` runs when the line is accepted. The room starts the job with it, however late. */
const changesIn = (tx: Transaction, line: typeof Input.Type) => {
  if (!Input.guards.start(line)) return {};
  const changes = line.start.bindings.flatMap((b) => {
    const change = "to" in b ? lend(tx, b.role, b.to).change : undefined;
    return change === undefined ? [] : [[b.role, change] as const];
  });
  return changes.length ? { changes: Object.fromEntries(changes) } : {};
};

function decide(
  tx: Transaction,
  claim: Claim,
  message: Schema.Json,
  programs: readonly Program.Any[],
  gate: RoomDoor["Service"],
  replay: boolean,
  shared: boolean,
  owned: boolean,
  lent: boolean,
  rooms: Rooms | undefined,
  mode: Mode,
  limit: number | undefined,
  check?: (tx: Transaction, program: string, version?: string) => boolean,
  source?: string,
  from?: Mark["origin"],
) {
  const { send } = claim;
  const key = keyOf(send);
  if (isMention(message) || isOfPost(tx, key)) return Result.fail(failure("invalid"));
  const previous = Option.getOrUndefined(tx.get(stream, key));
  if (previous) return Result.succeed(evidence(tx, previous));
  if (replay) return Result.fail(failure("unavailable"));
  const original = Option.getOrUndefined(tx.get(waiting, key));
  if (original) {
    if (original.type !== "pending" || original.id !== key || original.stream !== waiting)
      throw new Error("invalid pending send");
    const held = readClaim(original.body);
    // Nobody has read an answer that still waits, so its sender may have cut it to another limit since.
    const same = mode === "answer" ? { ...held, fingerprint: claim.fingerprint } : held;
    if (!Equal.equals(same, claim)) return Result.fail(failure("conflict"));
  }
  const save = (decision: Decision) => {
    append(tx, stream, key, "decision", {
      ...claim,
      decision,
      ...(decision._tag === "accepted" && source !== undefined ? { source } : {}),
    });
    return Result.succeed(decision);
  };
  const refuse = (reason: typeof Decision.cases.refused.Type.reason) =>
    save({ _tag: "refused", reason });
  if (mode === "private") return refuse("denied");
  const recipient = current(tx, claim.to, lent);
  if (!recipient) {
    // A held process may come back for this one answer. A saved refusal would stand for good.
    const { name, id } = claim.to;
    if (mode === "answer" && id && standingOf(resolve(tx, name), id) === "held")
      return Result.fail(failure("denied"));
    return refuse("NoProcess");
  }
  const { holder, life, to } = recipient;
  if (to.name.startsWith("rooms/") !== shared) return refuse("denied");
  if (owned) {
    const parent = holder.parent;
    if (!parent || parent.id !== send.issuer) return refuse("denied");
    const flow = resolve(tx, Process.Name.make(parent.process)).holder;
    if (
      flow?.id !== send.issuer ||
      // A start line's script is a root process, so its installed program says that it is a script.
      (flow.role !== "flow" &&
        !rooms?.project()?.starts.script(tx, { name: flow.process, id: flow.id })) ||
      flow.room !== to.room ||
      flow.place !== to.computer
    )
      return refuse("denied");
  }
  const canUse = Result.isSuccess(gate.check(to.room, "use"));
  // Use may come back, and the program still waits for this one answer. A saved refusal would stand for good.
  const deny = () => (mode === "answer" ? Result.fail(failure("denied")) : refuse("denied"));
  // Only a sender with use hears about the size.
  const large = canUse ? oversize(message, limit) : undefined;
  if (large !== undefined)
    return mode === "normal" || mode === "answer"
      ? Result.fail(tooLarge(large))
      : refuse("invalid");
  // A room may have stopped between the start of a job and its first message. A job that is held for a helper has its own program, so it gets that
  // message now and reads it later. Without this the room would try again until it ran out of restarts.
  const early = owned && rooms?.executable.lacksHelper(holder.id);
  const target = rooms?.executable(holder, early ? { waiting: true } : undefined);
  if (life.fate._tag === "down" || (rooms && !target)) {
    // A send that already waits keeps waiting. Its use is checked again once the job can take it.
    if (!original && !canUse) return deny();
    if (!original) append(tx, waiting, key, "pending", claim);
    if (rooms && !target) return Result.succeed(pending);
    return Result.succeed({ ...pending, after: tx.head(ProcessLedger.streamOf(to.name)).revision });
  }
  if (check && !check(tx, holder.program, holder.version)) return refuse("denied");
  if (!canUse) return deny();
  const line = shared ? Option.getOrUndefined(readLine(message)) : undefined;
  if (shared && !line) return refuse("invalid");
  // The room could only refuse this start later, so its sender hears it now.
  if (line && Input.guards.start(line) && rooms && !rooms.canStart(line)) return refuse("invalid");
  if (
    send.local.startsWith("timer:") ||
    !ProcessLedger.acceptsInput(
      target ? [target] : programs,
      holder.program,
      message,
      mode === "answer",
    )
  )
    return refuse("invalid");
  return save(
    placeMail(tx, claim, to, message, {
      ...(line
        ? { flow: { send, to }, ...changesIn(tx, line) }
        : tx.head(STREAM).revision === 0
          ? { delegated: true }
          : {}),
      ...(from ? { origin: from } : {}),
    }),
  );
}

export function placeMail(
  tx: Transaction,
  { send, senders }: Claim,
  to: typeof To.Type,
  message: Schema.Json,
  metadata: Program.Metadata,
) {
  const inbox = InboxLedger.streamOf(to.name);
  let entry = EntryId.make(send.local);
  while (Option.isSome(tx.get(inbox, entry))) entry = child(EntryName.make("message"), entry);
  const { position, revision } = append(
    tx,
    inbox,
    entry,
    "addressed",
    { send, to, senders, message },
    metadata,
  );
  return Decision.cases.accepted.make({ stream: inbox, entry, position, revision });
}

/** One saved request of a program: its name, its version, the id of the request and the message as it was saved. */
type Saying = readonly [
  program: string,
  version: string,
  id: Program.DeliveryId,
  input: Schema.Json,
];
/** The last number that is there, or 0. They count from 1 with no gap, so a long row is found in few looks. */
const lastOf = (isThere: (count: number) => boolean) => {
  let [low, high] = [0, 1];
  while (isThere(high)) [low, high] = [high, high * 2];
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (isThere(middle)) low = middle;
    else high = middle;
  }
  return low;
};

/** The accepted send behind a message of this job. A timer, and mail no command sent, has none. */
function addressed(
  tx: Pick<Transaction, "get">,
  job: Pick<typeof To.Type, "name" | "id">,
  id: Program.DeliveryId,
) {
  const entry = EntryId.make(id);
  const mail = Option.getOrUndefined(tx.get(InboxLedger.streamOf(job.name), entry));
  if (mail?.type !== "addressed") return;
  const { send, to } = readAddress(mail.body);
  return to.id === job.id ? { send, to, entry, revision: mail.revision } : undefined;
}

const settings = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const readRequest = Schema.decodeUnknownSync(
  Schema.Struct({ to: Destination, local: Program.DeliveryId, message: Schema.Json }),
  strict,
);

/** Both the command and a registered step enter here. The caller receives only the command methods. */
export function commands(
  ledger: Ledger["Service"],
  computer: Computer,
  senders: Chain,
  programs: readonly Program.Any[],
  root: typeof Process.Id.Type,
  raw?: Context.Context<Ledger>,
  rooms?: Rooms,
  executable = rooms?.executable,
  posts?: (options: Fabsh) => PostClient<SendDoor>,
  bound?: Effect.Success<ReturnType<typeof controls>>,
  personal?: ReturnType<typeof import("./PersonalScript.ts").personalScripts>["select"],
) {
  const { place: home, project } = computer;
  /** `into` is the room whose flow takes this line, when one does: it starts the job or the connection there. */
  const validWork = (tx: Transaction, source: Chain, checked: Work, into?: string) => {
    const readers = readersOf(source);
    const live = access(tx, project, source);
    if (Result.isFailure(live)) throw live.failure;
    const state = live.success;
    if (into !== undefined && Result.isFailure(state.gate.run(into))) return false;
    const same = (read: Request["room"]) =>
      Result.match(proof(state, read.room, project, home, readers), {
        onFailure: () => false,
        onSuccess: (value) => Equal.equals(value, read),
      });
    // The prompt may be browsing a read-only pack. Use belongs to the actual
    // recipient at admission and to the shared room at its first claim.
    if (!same(checked.room)) return false;
    for (const { to, registration, version } of checked.endpoints) {
      // A start uses the services its `with` names, and an edge its ends.
      if (Result.isFailure(state.gate.check(to.room, "use"))) return false;
      const actor = current(tx, to);
      if (!actor || actor.holder.program !== registration || actor.holder.version !== version)
        return false;
    }
    return checked.selections.every(({ source, read }) => {
      const entry = state.view.rooms.get(read.room)?.entries.get(source.name);
      if (
        entry?.kind !== "program" ||
        entry.id !== source.version ||
        source.room !== read.room ||
        !same(read)
      )
        return false;
      let room = "root";
      for (const part of source.registration.slice(1).split("/").slice(0, -1)) {
        const next = state.view.rooms.get(room)?.entries.get(part);
        if (next?.kind !== "room") return false;
        room = next.id;
      }
      return room === source.room;
    });
  };
  /** Waits for the next pause or resume, and looks again after a while. An opening host does not wait for it. */
  const parkedUntil = (after: Revision) =>
    Effect.andThen(
      ProcessLedger.parked,
      ledger.wait(pauses, after).pipe(Effect.timeoutOption(settings.recheck)),
    );
  const execute = Effect.fnUntraced(
    function* <V extends Verdict = never>(
      issuer: typeof Process.Id.Type,
      target: Destination,
      key: string,
      body: unknown,
      /** A program has none: the project's rows say what it may send. */
      door: SendDoor["Service"] | undefined,
      source: Behind,
      replay = false,
      checked?: Request,
      owned = false,
      mode: Mode | Routed = "normal",
      origin?: typeof Process.Name.Type,
      mark?: Mark,
      typed?: Typed<V>,
    ): Effect.fn.Return<Outcome | V, SendFailed> {
      const {
        to: requested,
        local,
        message,
      } = yield* Effect.try({
        try: () => readRequest(structuredClone({ to: target, local: key, message: body })),
        catch: invalid,
      });
      const send = { issuer, local };
      // A script's line to a process it did not start.
      const lent = mode === "step" && origin !== undefined && target.id !== issuer;
      const program = "_tag" in source ? source : undefined;
      const people = "_tag" in source ? undefined : source;
      const own = program && rooms?.project();
      if (program && !own) return yield* failure("unauthenticated");
      const readers: Claim["senders"] = program ? [program] : readersOf(people!);
      const writer = own
        ? own.runner
        : raw && people && !Equal.equals(people, senders)
          ? (yield* Effect.scoped(stamped(raw, people))).runner
          : ledger;
      /** What a program may do as itself, by the process that sends and the program it runs. */
      const sender = (tx: Transaction) => {
        const name = origin ?? scriptOf(tx, target);
        const start = name && resolve(tx, name, issuer).original;
        if (!own || !name || !start) return { acts: "no" as const };
        const acts = own.starts.acts(tx, { name, id: issuer });
        // Its row is for its own steps. A process that its line lent it is none of them, in whatever room that one is.
        return { room: start.room, acts: lent && acts === "may" ? "no" : acts };
      };
      const enter = (tx: Transaction): Result.Result<RoomDoor["Service"], SendFailed> => {
        if (!own) return authenticate(tx, door!, computer, people!);
        const { acts, room: home } = sender(tx);
        return Result.succeed({
          check: (room) =>
            acts === "may" && room === home
              ? Result.void
              : Result.fail(new TreeRefused({ reason: "denied" })),
        });
      };
      const transact = <A>(
        step: (tx: Transaction, gate: RoomDoor["Service"]) => Result.Result<A, SendFailed>,
      ) =>
        writer
          .transaction((tx) =>
            Result.map(enter(tx), (gate) => ({
              standalone: tx.head(STREAM).revision === 0,
              answer: step(tx, gate),
            })),
          )
          .pipe(
            Effect.mapError(unavailable),
            Effect.flatMap(Effect.fromResult),
            Effect.flatMap(({ standalone, answer }) => {
              // A waiting handler may run immediately. Let the SQLite transaction finish first.
              if (standalone && people && door) rooms?.bindDoor(people, door);
              return Effect.fromResult(answer);
            }),
          );
      const to = Schema.is(To)(requested)
        ? requested
        : yield* transact<Destination>((tx) => {
            const id = keyOf(send);
            const previous = Option.getOrUndefined(tx.get(stream, id));
            const pending = Option.getOrUndefined(tx.get(waiting, id));
            const original = previous
              ? readSaved(previous.body)
              : pending
                ? readClaim(pending.body)
                : undefined;
            if (original)
              return Result.succeed({
                ...original.to,
                ...requested,
                computer: original.to.computer,
              });
            const { holder, original: registered } = resolve(tx, requested.name, requested.id);
            const chosen = requested.id === undefined ? holder : registered;
            if (!chosen?.room) return Result.succeed(requested);
            return Result.succeed({
              ...requested,
              id: chosen.id,
              room: chosen.room,
              computer: chosen.place,
            });
          });
      const request = {
        send,
        project,
        home,
        requester: readers[0],
        senders: readers,
        to,
        ...(checked?.source !== undefined ? { sourceHash: yield* digest(checked.source) } : {}),
        ...(mark?.held ? { held: { step: mark.held, ...mark.origin } } : {}),
      };
      const fingerprint = yield* digest({ ...request, message });
      const claim = { ...request, fingerprint };
      const guard = checked
        ? (tx: Transaction, program: string, version?: string) => {
            if (
              checked.actor &&
              (checked.actor.registration !== program || checked.actor.version !== version)
            )
              return false;
            if (checked.shared && (!rooms || !rooms.current(tx, checked.to))) return false;
            return (
              !!people &&
              validWork(tx, people, checked, checked.shared ? checked.to.room : undefined)
            );
          }
        : undefined;
      /**
       * What a script's send becomes when its sender may not use the job any more: refused, and saved, since the script saved the send and
       * offers it again at the next open. An answer already saved stands. Any other failure stays a failure.
       */
      const aside = (cause: SendFailed) =>
        // The host writes this row: the sender may have no place in the project any more.
        (own ? writer : ledger)
          .transaction((tx): Result.Result<Decision | Evidence, SendFailed> => {
            if (people) {
              // A lent process can be in another room than the script. The sender needs both.
              const from = lent ? resolve(tx, origin).holder?.room : undefined;
              const permit = Result.flatMap(access(tx, project, people), ({ gate }) =>
                Result.all([
                  gate.check(to.room!, "use"),
                  ...(from === undefined ? [] : [gate.check(from, "use")]),
                ]),
              );
              if (Result.isSuccess(permit) || permit.failure.reason === "unavailable")
                return Result.fail(cause);
            } else if (sender(tx).acts !== "no") return Result.fail(cause);
            const previous = Option.getOrUndefined(tx.get(stream, keyOf(send)));
            if (previous) return Result.succeed(evidence(tx, previous));
            const decision = Decision.cases.refused.make({ reason: "denied" });
            append(tx, stream, keyOf(send), "decision", { ...claim, decision });
            return Result.succeed(decision);
          })
          .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      const attempt = Effect.gen(function* (): Effect.fn.Return<Attempt | V, SendFailed> {
        for (;;) {
          const answer = yield* transact<Attempt | Evidence | Revision | V>((tx, gate) => {
            if (
              rooms &&
              (origin || owned) &&
              !replay &&
              Option.isNone(tx.get(stream, keyOf(send)))
            ) {
              // The row it needs may come back at a later open, so the send waits, as it does for a pause. A second lock: the script's own turn
              // already waited for the row in `verify`.
              if (own && sender(tx).acts === "waits")
                return Result.succeed(tx.head(pauses).revision);
              const sourceName = origin ?? resolve(tx, to.name).holder?.parent?.process;
              if (sourceName) {
                const name = Process.Name.make(sourceName);
                const holder = resolve(tx, name).holder;
                if (
                  !holder?.room ||
                  holder.id !== issuer ||
                  Result.isFailure(gate.check(holder.room, "use"))
                )
                  return Result.fail(failure("denied"));
                const after = held(tx, { id: issuer, name }, { project, computer: home }, root);
                if (after === false) return Result.fail(failure("denied"));
                if (after !== undefined) return Result.succeed(after);
              }
            }
            const place = (from = mark?.origin) =>
              decide(
                tx,
                claim,
                message,
                programs,
                gate,
                replay,
                // Only a line may enter a room, and what its own host asks of it.
                !!checked?.shared || (issuer === claim.to.id && Equal.equals(message, ask)),
                owned,
                lent,
                rooms,
                typeof mode === "function" ? mode(tx) : mode,
                computer.messageBytes,
                guard,
                checked?.source,
                from,
              );
            // A line that was admitted before, or waits for its job, keeps the way it took then.
            const known = [stream, waiting].some((s) => Option.isSome(tx.get(s, keyOf(send))));
            const verdict = known ? undefined : typed?.(tx, local, place);
            if (!verdict) return place();
            return Result.isResult(verdict) ? verdict : Result.succeed(verdict);
          }).pipe(Effect.catchIf(() => (owned || lent) && Schema.is(To)(to), aside));
          if (typeof answer === "number") {
            yield* parkedUntil(answer).pipe(Effect.mapError(unavailable));
            continue;
          }
          if (!("saved" in answer)) return answer;
          const { decision, source: _source, ...first } = yield* verify(answer);
          if (
            !Equal.equals(claim, first) ||
            (decision._tag === "accepted" && !Equal.equals(answer.message, message))
          )
            return yield* failure("conflict");
          return decision;
        }
      });
      const answer = yield* attempt;
      if (answer._tag !== "pending") return answer;
      if (mode === "route" || typeof mode === "function") return pending;
      const first = answer.after;
      if (first === undefined) return pending;
      const wait = Effect.gen(function* () {
        let after = first;
        for (;;) {
          yield* writer
            .wait(ProcessLedger.streamOf(to.name), after)
            .pipe(Effect.timeoutOption(settings.recheck), Effect.mapError(unavailable));
          const next = yield* attempt;
          if (next._tag !== "pending") return next;
          if (next.after === undefined) return pending;
          after = next.after;
        }
      });
      return Option.getOrElse(yield* Effect.timeoutOption(wait, settings.answer), () => pending);
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );

  const submit = Effect.fn("os.submit")(function* (
    to: typeof To.Type,
    local: Program.DeliveryId,
    body: Schema.Json,
  ) {
    const target = yield* Schema.decodeUnknownEffect(To, strict)(to).pipe(Effect.mapError(invalid));
    return yield* execute(root, target, local, body, yield* SendDoor, senders);
  });
  const admit = Effect.fnUntraced(function* (
    to: typeof To.Type,
    local: Program.DeliveryId,
    message: Schema.Json,
    checked?: Request,
    exposed = true,
  ) {
    return yield* execute(
      root,
      to,
      local,
      message,
      yield* SendDoor,
      senders,
      false,
      checked,
      false,
      exposed ? "route" : "private",
    );
  });
  const send = Effect.fn("os.send")(
    function* (to: typeof Recipient.Type, local: Program.DeliveryId, body: Schema.Json) {
      const recipient = yield* Schema.decodeUnknownEffect(
        Recipient,
        strict,
      )(to).pipe(Effect.mapError(invalid));
      const answer = yield* execute(
        root,
        { ...recipient, computer: home },
        local,
        body,
        yield* SendDoor,
        senders,
      );
      if (answer._tag === "pending") return yield* failure("unavailable");
      if (answer._tag === "refused")
        return yield* failure(answer.reason === "denied" ? "denied" : "invalid");
    },
    Effect.mapError(
      (cause: SendFailed) =>
        new StartRefused({
          reason: cause.reason === "conflict" ? "invalid" : cause.reason,
          cause: Redacted.make(cause),
        }),
    ),
  );

  const sendFrom = Effect.fnUntraced(function* (
    issuer: typeof Process.Id.Type,
    name: typeof Process.Name.Type,
    key: string,
    message: unknown,
    metadata: Schema.Json,
    replay: boolean,
    origin?: typeof Process.Name.Type,
  ) {
    const chain = Option.getOrUndefined(
      stamp(
        Option.getOrUndefined(Schema.decodeUnknownOption(Schema.JsonObject)(metadata))?.identity,
      ),
    )?.senders;
    if (!chain) return yield* Effect.die(failure("unauthenticated"));
    const result = yield* Effect.result(
      execute(
        issuer,
        { name, computer: home },
        key,
        message,
        SendDoor.bound(project, home, chain),
        chain,
        replay,
        undefined,
        false,
        "step",
        origin,
      ),
    );
    if (Result.isFailure(result)) {
      if (result.failure.reason === "conflict")
        return yield* new Process.SendConflict({ process: name });
      return yield* Effect.die(result.failure);
    }
    if (result.success._tag === "pending") return yield* Effect.die(failure("unavailable"));
    if (result.success._tag === "refused") return yield* new Process.NoProcess({ process: name });
  });

  const read = Effect.fnUntraced(
    function* (room: string | undefined, send: Send | undefined, outcomes = false) {
      const door = yield* SendDoor;
      const recipient = outcomes ? yield* ProcessLedger.Recipient : undefined;
      if (recipient && send && recipient !== send.issuer) return yield* failure("denied");
      const requester = readersOf(senders)[0];
      const visible = yield* ledger
        .transaction((tx) =>
          Result.gen(function* () {
            const gate = yield* authenticate(tx, door, computer, senders);
            // The result of a mention is read beside its post, and only there. The answer is the same for every name.
            if (send && isOfPost(tx, keyOf(send))) return yield* Result.fail(failure("denied"));
            const all = send
              ? Option.toArray(tx.get(stream, keyOf(send)))
              : yield* Result.mapError(rows(tx, stream), unavailable);
            const shown: Evidence[] = [];
            for (const row of all) {
              const record = evidence(tx, row);
              const { saved } = record;
              const mine = permitted(tx, record, requester);
              // A failed first lookup has no room. Only the verified project senders may see it.
              // Never borrow the read permission of a later registration.
              const original = saved.to.room;
              if (
                saved.project !== project ||
                !mine ||
                (recipient && recipient !== saved.send.issuer) ||
                (original !== undefined && Result.isFailure(gate.check(original, "read")))
              ) {
                if (send) return yield* Result.fail(failure("denied"));
                continue;
              }
              if (room === undefined || room === original) shown.push(record);
            }
            return shown;
          }),
        )
        .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      const checked = yield* Effect.forEach(
        visible,
        Effect.fnUntraced(function* (record): Effect.fn.Return<Visible, SendFailed> {
          const { send, to, decision } = yield* verify(record);
          const outcome =
            outcomes && decision._tag === "accepted" && to.id && record.message !== undefined
              ? yield* outcomeOf(
                  ledger,
                  send,
                  { name: to.name, id: to.id },
                  decision,
                  record.message,
                )
              : undefined;
          return { send, to, decision, ...(outcome ? { outcome } : {}) };
        }),
      );
      return yield* ledger
        .transaction((tx) =>
          Result.map(authenticate(tx, door, computer, senders), (gate) => {
            // One reading of the tree and the endings serves every row of this transaction, and none is taken when no row needs it.
            let jobs: ReturnType<NonNullable<typeof bound>["consequences"]> | undefined;
            return checked
              .filter((row) => !row.to.room || Result.isSuccess(gate.check(row.to.room, "read")))
              .map((row) => {
                if (!bound || !row.outcome || !row.to.id) return row;
                jobs ??= bound.consequences(tx);
                const risks = jobs.risks(row.to.id);
                return risks.length ? { ...row, outcome: { ...row.outcome, risks } } : row;
              });
          }),
        )
        .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
  const find = (room?: string) => read(room, undefined, true);
  const result = Effect.fnUntraced(function* (send: Send) {
    const key = yield* Schema.decodeUnknownEffect(
      Send,
      strict,
    )(send).pipe(Effect.mapError(invalid));
    return (yield* read(undefined, key, true))[0]?.outcome;
  });
  const lookup = Effect.fnUntraced(function* (
    send: Send,
  ): Effect.fn.Return<Outcome, SendFailed, SendDoor> {
    const key = yield* Schema.decodeUnknownEffect(
      Send,
      strict,
    )(send).pipe(Effect.mapError(invalid));
    return (yield* read(undefined, key))[0]?.decision ?? pending;
  });
  const chainOf = (metadata: Program.Metadata) =>
    Option.getOrUndefined(stamp(metadata.identity))?.senders;
  const byProject = (metadata: Program.Metadata) =>
    Option.exists(projectOf(metadata), (stamp) => stamp.project === project);
  /** Who sends what a script chose: the people behind the message it acts on, or its own program when only the project is behind it. */
  const senderOf = Effect.fnUntraced(function* (
    metadata: Program.Metadata,
    script: (tx: Transaction) => Job | undefined,
  ): Effect.fn.Return<Behind | undefined> {
    const chain = chainOf(metadata);
    if (chain || !byProject(metadata)) return chain;
    return yield* ledger
      .transaction((tx) => {
        const job = script(tx);
        const start = job && resolve(tx, job.name, job.id).original;
        const id = start && programOf(start.program);
        return id === undefined ? undefined : Reader.cases.program.make({ id });
      })
      .pipe(Effect.orDie);
  });
  const doorOf = (from: Behind) =>
    "_tag" in from ? undefined : SendDoor.bound(project, home, from);
  /** Send what a script or a room chose, as whoever is behind it. */
  const sendAs = Effect.fnUntraced(function* (
    issuer: typeof Process.Id.Type,
    { to, local, message, metadata }: typeof ScriptAction.Type,
    mode: Mode | Routed,
    /** The script's own name, for a send to a process that it did not start itself. */
    lender?: typeof Process.Name.Type,
  ) {
    const from = yield* senderOf(metadata, (tx) => {
      const name = lender ?? scriptOf(tx, to);
      return name && { name, id: issuer };
    });
    if (!from || (!raw && !Equal.equals(from, senders)))
      return yield* Effect.die(failure("unauthenticated"));
    return yield* execute(
      issuer,
      to,
      local,
      message,
      doorOf(from),
      from,
      false,
      undefined,
      lender === undefined,
      mode,
      lender,
      markOf(metadata),
    ).pipe(Effect.orDie);
  });
  const permits: ScriptHost["Service"]["permits"] = (tx, metadata, room, job) => {
    if (byProject(metadata)) {
      const starts = rooms?.project()?.starts;
      if (starts?.acts(tx, job) !== "may") return false;
      if (room === resolve(tx, job.name, job.id).original?.room) return true;
      // The line, or the script that started it, gave a script these processes to use.
      const lent = starts.script(tx, job)?.borrowed;
      return !!lent?.some((b) => b._tag === "process" && b.to.room === room);
    }
    const chain = chainOf(metadata);
    return (
      !!chain &&
      Result.match(access(tx, project, chain), {
        onSuccess: ({ gate }) => takesFrom(gate, room),
        onFailure: () => false,
      })
    );
  };
  const reading: Reading = {
    executable: (start) => executable?.(start),
    contractOf,
    standingOf,
    linesOf: (tx, flow, look) =>
      rooms?.linesOf(tx, flow, look) ?? {
        lines: [],
        connections: () => ({ read: [], unread: false }),
      },
  };
  const watches = watcher(ledger);
  /**
   * Where the wake-up with this id stands. One refused or set aside, since its sender had lost access or a room's look changed nothing, leaves
   * its place to the next id.
   */
  const standing = (tx: Transaction, job: typeof To.Type, first: Program.DeliveryId) => {
    let id = first;
    for (;;) {
      const key = keyOf({ issuer: job.id, local: id });
      const row = Option.getOrUndefined(tx.get(stream, key));
      if (!row) return { id, sent: false };
      const { decision } = evidence(tx, row).saved;
      if (decision._tag === "accepted" && Option.isNone(tx.get(refusals, key)))
        return { id, sent: true };
      id = Program.DeliveryId.make(child(EntryName.make("again"), EntryId.make(id)));
    }
  };
  /** Puts one message of its own host in a job's inbox, in the name of these people, or of the job's own program. */
  const put = Effect.fnUntraced(function* (
    job: typeof To.Type,
    id: Program.DeliveryId,
    message: Schema.Json,
    from: Behind,
  ) {
    const paused = yield* ledger
      .transaction((tx) => held(tx, job, { project, computer: home }))
      .pipe(Effect.mapError(unavailable));
    if (paused === false) return "gone";
    // A paused job hears its news after the resume, so nothing is saved for it before.
    if (paused !== undefined) return "later";
    const reply = yield* execute(
      job.id,
      job,
      id,
      message,
      doorOf(from),
      from,
      false,
      undefined,
      false,
      "step",
      job.name,
    );
    if (reply._tag === "accepted") return "told";
    // Lost access can come back. Nothing else that refuses such a message can.
    return reply._tag === "refused" && reply.reason !== "denied" ? "gone" : "later";
  });
  /** Tells a waiting job its news once, whatever became of a try that was refused. */
  const tell = Effect.fnUntraced(function* (
    job: typeof To.Type,
    first: Program.DeliveryId,
    message: Schema.Json,
    from: Behind | undefined,
  ) {
    if (!from) return yield* Effect.die(failure("unauthenticated"));
    const { id, sent } = yield* ledger
      .transaction((tx) => standing(tx, job, first))
      .pipe(Effect.orDie);
    return sent ? "told" : yield* Effect.orDie(put(job, id, message, from));
  });
  const scripts = ScriptHost.of({
    unwatch: watches.end,
    watch: (job, metadata, wait) =>
      watches.set(
        job,
        wait && {
          ...wait,
          tell: (id) =>
            Effect.flatMap(
              senderOf(metadata, () => job),
              (from) => tell(job, id, wake, from),
            ),
        },
      ),
    ...(rooms ? { resolveChild: rooms.resolveChild } : {}),
    reading,
    ledger,
    place: home,
    answers: (job, id, questions) =>
      ledger.transaction((tx) => {
        const mail = addressed(tx, job, id);
        return mail && questions.find((q) => Equal.equals(arrival(tx, q), mail.send));
      }),
    permits,
    verify: Effect.fnUntraced(function* (metadata, room, job) {
      for (;;) {
        const answer = yield* ledger.transaction((tx) => {
          const waits = byProject(metadata) && rooms?.project()?.starts.acts(tx, job) === "waits";
          return waits ? tx.head(pauses).revision : permits(tx, metadata, room, job);
        });
        if (typeof answer === "boolean") return answer;
        // Its row may come back at a later open. A turn cut by a crash waits for that too, and does not end as one that lost its access.
        yield* parkedUntil(answer);
      }
    }),
    line: (job) => ledger.transaction((tx) => rooms?.project()?.starts.line(tx, job)),
    wasSetAside: (tx, job, id) => {
      const mail = addressed(tx, job, id);
      return !!mail && Option.isSome(tx.get(refusals, keyOf(mail.send)));
    },
    setAside: (job, id, line) =>
      ledger
        .transaction((tx) => {
          const mail = addressed(tx, job, id);
          if (!mail || Option.isSome(tx.get(refusals, keyOf(mail.send)))) return;
          append(tx, refusals, keyOf(mail.send), "refused", {
            ...mail,
            ...(line === undefined ? { reason: "denied" } : { reason: "question", line }),
          });
        })
        .pipe(Effect.orDie),
    dispatch: Effect.fnUntraced(function* (issuer, action, lender) {
      const reply = yield* sendAs(issuer, action, "step", lender);
      if (reply._tag === "pending") return yield* Effect.die(failure("unavailable"));
    }),
  });
  const offer: Rooming["offer"] = (issuer, action, refused) =>
    Effect.map(
      sendAs(issuer, action, (tx) => (refused(tx) ? "private" : "route")),
      (reply) => reply._tag !== "pending",
    );
  const attend: Rooming["attend"] = (room, look) => {
    // Each look names the streams its answer rests on, the room's own record among them. So a round in which none of them grew reads only
    // where they end.
    let last: Effect.Success<typeof look> | undefined;
    return watches.set(room, {
      wakes: true,
      streams: Effect.sync(() => last?.streams ?? []),
      look: Effect.map(look, (found) => {
        last = found;
        const { id, blocked } = found;
        return id ? { id } : blocked ? { blocked } : "nothing";
      }),
      tell: (id) => tell(room, id, ask, last?.behind),
    });
  };
  /** What this person sent from the room came to. `joined` when a prompt on a joined computer reads it. */
  const notices = Effect.fnUntraced(function* (
    pin: Read,
    joined = false,
  ): Effect.fn.Return<readonly Notice[], SendFailed, SendDoor> {
    const original = reader(ledger, project, home, senders);
    yield* original.resume(pin).pipe(Effect.mapError(() => failure("denied")));
    const controlsHere = bound ?? (yield* controls(computer, senders));
    const door = yield* SendDoor;
    const issuer = yield* ProcessLedger.Recipient;
    const enter = (tx: Transaction) => authenticate(tx, door, computer, senders);
    const actor = readersOf(senders)[0];
    const own = yield* ownOutcomes(ledger, enter, {
      project,
      requester: actor,
      room: pin.room,
      issuer,
    });
    const output = yield* ledger
      .transaction((tx, prefix) =>
        Result.map(enter(tx), (gate) => {
          const output: Notice[] = [];
          // Without `text`, only what is left running is told.
          const show = (
            id: string,
            actor: string,
            text: string | undefined,
            risks: readonly string[],
          ) => {
            if (text !== undefined) output.push({ id, actor, text });
            for (const risk of risks)
              output.push({ id: JSON.stringify([id, risk]), actor, text: risk });
          };
          const jobs = controlsHere.consequences(tx, prefix);
          const readable = Result.isSuccess(gate.check(pin.room, "read"));
          for (const { key, send, job, ...told } of readable ? own : [])
            if ("text" in told)
              show("send:" + key, actor.id, (joined && told.joined) || told.text, []);
            else
              show(
                "send:" + key,
                actor.id,
                // An input that went well says nothing of its own. What it started says what happened.
                told.outcome._tag === "answered" ? undefined : sentence(send, told.outcome),
                bound ? jobs.risks(job) : [],
              );
          for (const item of jobs.ended(pin.room))
            show("end:" + item.id, item.actor, item.text, item.risks);
          return output;
        }),
      )
      .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
    yield* original.resume(pin).pipe(Effect.mapError(() => failure("denied")));
    return output;
  });
  const inspect = inspection(ledger, computer, senders, executable);
  const starts = startReader(ledger, computer, senders, executable);
  const mayDo = (tx: Transaction, door: SendDoor["Service"], work: Work) =>
    Result.flatMap(authenticate(tx, door, computer, senders), (gate) =>
      Result.isFailure(gate.check(work.room.room, "use")) ||
      !validWork(tx, senders, work, work.room.room)
        ? Result.fail(failure("denied"))
        : Result.void,
    );
  const shell = (options: Fabsh) =>
    fabsh(options, reader(ledger, project, home, senders), {
      notices,
      asker: senders[0].actsFor,
      limit: computer.messageBytes,
      rooms,
      bind: rooms
        ? (issuer, input) =>
            Effect.flatMap(
              bound ? Effect.succeed(bound) : controls(computer, senders),
              (installed) => installed.bind(ledger, issuer, root, input),
            )
        : undefined,
      inspect,
      starts,
      control: rooms
        ? (issuer, line, mode, ask) =>
            Effect.flatMap(
              bound ? Effect.succeed(bound) : controls(computer, senders),
              (installed) => installed.forRunner(ledger, issuer, root)(line, mode, ask),
            )
        : undefined,
      posts: posts?.(options),
      personal,
      resolve: Effect.fnUntraced(function* (work) {
        const door = yield* SendDoor;
        return yield* rooms!.resolve(
          work.room.room,
          (tx) => mayDo(tx, door, work),
          options.confirm,
        );
      }),
      look: Effect.fnUntraced(function* (work, read) {
        const door = yield* SendDoor;
        return yield* ledger
          .transaction((tx) =>
            Result.flatMap(mayDo(tx, door, work), () =>
              Result.map(
                Result.mapError(access(tx, project, senders), unavailable),
                ({ view, gate }) =>
                  read(tx, reading, (job) => {
                    const route = view.route(job.room!);
                    const seen =
                      route.length > 0 &&
                      route.every((room) => Result.isSuccess(gate.check(room, "read")));
                    return seen ? `@${labelOf(job)} in ${pathOf(view, job.room!)}` : undefined;
                  }),
              ),
            ),
          )
          .pipe(
            Effect.mapError(unavailable),
            Effect.flatMap(Effect.fromResult),
            Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
          );
      }),
      open: Effect.gen(function* () {
        const door = yield* SendDoor;
        yield* ledger
          .transaction((tx) => authenticate(tx, door, computer, senders))
          .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      }),
      waits: Effect.fnUntraced(function* (local, { actor, to, message: input, question }) {
        const installed = bound ?? (yield* controls(computer, senders));
        if (!executable || !actor || !Schema.is(AnswerRequest.fields.input)(input))
          return looked(undefined);
        const door = yield* SendDoor;
        const name = Process.Name.make(aliasOf(to.name));
        const about = question ? { question } : {};
        const request = { _tag: "answer", name, to, local, input, ...about } as const;
        const verdict = yield* ledger
          .transaction((tx) =>
            Result.map(authenticate(tx, door, computer, senders), () =>
              installed.look({
                // Only what reads. A look has nothing to write with.
                tx: { read: tx.read, head: tx.head, get: tx.get },
                root,
                reading,
                request,
              }),
            ),
          )
          .pipe(
            Effect.mapError(unavailable),
            Effect.flatMap(Effect.fromResult),
            Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
          );
        return Schema.is(ControlFailed)(verdict)
          ? yield* failure(verdict.reason, verdict)
          : looked(verdict);
      }),
      send: Effect.fnUntraced(function* (issuer, local, request) {
        const installed = bound ?? (yield* controls(computer, senders));
        const { to, question, message } = request;
        const name = aliasOf(to.name);
        const about = question ? { question } : {};
        const outcome = yield* execute<Verdict>(
          issuer,
          to,
          local,
          message,
          yield* SendDoor,
          senders,
          false,
          request,
          false,
          "normal",
          undefined,
          undefined,
          executable && request.actor && Schema.is(AnswerRequest.fields.input)(message)
            ? (tx, local, place): ReturnType<Typed<Verdict>> => {
                const reply = installed.answer({
                  tx,
                  root,
                  reading,
                  issuer,
                  place,
                  request: { _tag: "answer", name, to, local, input: message, ...about },
                });
                return Schema.is(ControlFailed)(reply)
                  ? Result.fail(failure(reply.reason, reply))
                  : reply;
              }
            : undefined,
        );
        if (outcome._tag === "refused") {
          return {
            _tag: "refused" as const,
            fault: {
              code: outcome.reason,
              range: request.range,
              explanation: "why" in outcome ? say(outcome.why) : plain,
              related: [],
            },
            ...("questions" in outcome ? { questions: outcome.questions } : {}),
          };
        }
        return outcome;
      }),
    });
  const step = Effect.fnUntraced(function* (send: Send) {
    const key = yield* Schema.decodeUnknownEffect(
      Send,
      strict,
    )(send).pipe(Effect.mapError(invalid));
    const receipt = (yield* read(undefined, key))[0];
    if (!rooms || !receipt || receipt.decision._tag !== "accepted") return;
    const result = yield* rooms.step(key);
    if (
      result &&
      (!Equal.equals(receipt.to, result.to) ||
        !Equal.equals(result.senders, senders) ||
        receipt.decision.entry !== result.entry)
    )
      return yield* failure("denied");
    return result;
  });
  /** A saved request and the people behind it, once they may still use its room. */
  const usable = Effect.fnUntraced(function* (...request: Saying) {
    const saved = yield* requestOf(ledger, computer, ...request);
    yield* ledger
      .transaction((tx) => mayUse(tx, computer, saved.to.room, saved.senders))
      .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
    return saved;
  });
  /**
   * The saved request, for a sender who may still use the room. It fails `denied` when that sender may not, and also when the
   * process is only held, so no failure here says that the request is over. `askers` tells those apart.
   */
  const bind = Effect.fnUntraced(
    function* (...request: Saying) {
      const { recipient, to, senders: chain } = yield* usable(...request);
      const door = SendDoor.bound(project, home, chain);
      return {
        recipient,
        senders: chain,
        answer: (token: string, message: Schema.Json) =>
          execute(
            recipient,
            to,
            token,
            message,
            door,
            chain,
            false,
            undefined,
            false,
            "answer",
          ).pipe(Effect.map((outcome) => outcome._tag === "accepted")),
      };
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
  /**
   * Tells the process that got this request that its host has news, in the name of the people behind the request. The message holds nothing, so
   * whoever is woken asks its host. One is under way at a time for each request. One that is over leaves its place to the next, however it
   * ended, so a host that asks again for as long as it has news is heard in the end. It fails as `bind` does.
   */
  const wakeFor = Effect.fnUntraced(
    function* (...request: Saying) {
      const { recipient, to, senders: chain } = yield* usable(...request);
      const idOf = (count: number) =>
        Program.DeliveryId.make(child(EntryName.make("wake-" + count), EntryId.make(request[2])));
      const { last, fate } = yield* ledger.transaction((tx) => {
        const key = (count: number) => keyOf({ issuer: recipient, local: idOf(count) });
        const last = lastOf((count) => Option.isSome(tx.get(stream, key(count))));
        const row = Option.getOrUndefined(tx.get(stream, key(last)));
        const decision = row && evidence(tx, row).saved.decision;
        // One that was refused, before it was saved or by the process, is over.
        if (decision?._tag !== "accepted" || Option.isSome(tx.get(refusals, key(last))))
          return { last };
        const mail = Option.getOrThrow(tx.get(decision.stream, decision.entry));
        return {
          last,
          fate: ProcessLedger.deliveryResult(tx, to.name, recipient, mail, namedWake),
        };
      });
      if (fate) {
        const found = Option.getOrUndefined(yield* fate);
        if (found?.answered === undefined && found?.refused === undefined) return;
      }
      // It ended just now, or it is a program that takes no such message.
      if ((yield* put(to, idOf(last + 1), namedWake, chain)) === "gone")
        return yield* failure("denied");
    },
    Effect.mapError((cause) => (Schema.is(SendFailed)(cause) ? cause : unavailable(cause))),
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
  const prepare = (options: Fabsh, path: string, pin: Read) => shell(options).host(path, pin);
  const client = (options: Fabsh) => {
    const { prompt, exec, command } = shell(options);
    return { prompt, exec, command };
  };
  const follow = followOn(ledger, computer, senders, root, executable);
  const observer = Program.Follow.of({
    contract: Program.Follow.contract,
    call: Effect.fnUntraced(function* (input) {
      const request = Schema.decodeUnknownSync(Program.FollowRequest, strict)(input);
      const recipient = yield* ProcessLedger.Recipient;
      const delivery = yield* ProcessLedger.currentDelivery;
      if (!recipient || !delivery) return yield* Effect.die(failure("unauthenticated"));
      // A wake belongs to the registered watcher. The protected opening
      // names the original inbox entry even when this step has no sender.
      const stream = "os/follows/" + (yield* digest([project, home, recipient, request.id]));
      const { address, step } = yield* ledger
        .transaction((tx) => {
          const initiating =
            request._tag === "open"
              ? delivery.id
              : Schema.decodeUnknownSync(
                  Boundary,
                  strict,
                )(Option.getOrThrow(tx.get(stream, EntryId.make("open"))).body).initiating;
          if (!initiating) throw failure("unauthenticated");
          const inbox = InboxLedger.streamOf(delivery.name);
          const row = Option.getOrThrow(tx.get(inbox, EntryId.make(initiating)));
          const address = readAddress(row.body);
          if (
            address.to.id !== recipient ||
            address.to.name !== delivery.name ||
            !current(tx, address.to)
          )
            throw failure("unauthenticated");
          return {
            address,
            step: request._tag === "open" ? delivery : { id: initiating, metadata: row.metadata },
          };
        })
        .pipe(Effect.orDie);
      const chain = yield* deliveryOf(ledger, address, step, address.message, computer).pipe(
        Effect.orDie,
      );
      const writer = raw ? (yield* Effect.scoped(stamped(raw, chain))).runner : ledger;
      return yield* followOn(writer, computer, chain, recipient, executable, {
        stream,
        initiating: step.id,
      })(request).pipe(
        Effect.provideService(SendDoor, SendDoor.bound(project, home, chain)),
        Effect.orDie,
      );
    }),
  });
  return {
    submit,
    admit,
    send,
    sendFrom,
    find,
    result,
    inspect,
    starts,
    lookup,
    step,
    follow,
    observer,
    scripts: { ...scripts, offer, attend },
    bind,
    wake: wakeFor,
    prepare,
    notices,
    fabsh: client,
    /** The process that holds this name in the room now, if these senders may see it. */
    named: (options: Fabsh, read: Read, name: string) =>
      shell(options)
        .jobAt(read, name)
        .pipe(
          Effect.mapError((cause) => (cause._tag === "SendFailed" ? cause : unavailable(cause))),
        ),
  };
}

/** Whether a row's own stamp proves the senders that a message names: these people, or one of the project's own programs. */
export const proven = (
  metadata: Program.Metadata,
  { senders }: Pick<Saved, "senders">,
  project: string,
) => {
  const people = Option.getOrUndefined(stamp(metadata.identity))?.senders;
  // Asking that each sender is a program is a second lock: `Writers.ts` saves a row with the project's stamp only when one program sent it.
  return people
    ? Equal.equals(senders, readersOf(people))
    : senders.every(Reader.guards.program) &&
        Option.exists(projectOf(metadata), (stamp) => stamp.project === project);
};
/**
 * Verify the exact delivery, including its original stamp, before a step can start. It answers with the people behind it, or with nobody when
 * one of the project's own programs sent it.
 */
export const delivered = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  { send, to }: { send: Send; to: typeof To.Type },
  step: Program.Step["Service"],
  input: Schema.Json,
  computer: Computer,
) {
  const checked = yield* ledger.transaction((tx) => {
    const row = Option.getOrThrow(tx.get(stream, keyOf(send)));
    const record = evidence(tx, row);
    const { decision } = record.saved;
    if (
      decision._tag !== "accepted" ||
      decision.entry !== EntryId.make(step.id) ||
      !Equal.equals(
        Option.getOrThrow(tx.get(decision.stream, decision.entry)).metadata,
        step.metadata,
      )
    )
      throw new Error("mismatched delivery");
    return record;
  });
  const saved = yield* verify(checked);
  if (
    saved.project !== computer.project ||
    saved.home !== computer.place ||
    !Equal.equals(saved.to, to) ||
    !proven(step.metadata, saved, computer.project) ||
    !Equal.equals(input, checked.message)
  )
    return yield* failure("invalid");
  return Option.getOrUndefined(stamp(step.metadata.identity))?.senders;
});
/** The people behind a delivery, for work that needs somebody. */
export const deliveryOf = (...delivery: Parameters<typeof delivered>) =>
  Effect.flatMap(delivered(...delivery), (people) =>
    people ? Effect.succeed(people) : Effect.fail(failure("denied")),
  );

/** The room a process works in, by its id: where its accepted messages were sent. */
export const landing = (tx: Transaction, recipient: typeof Process.Id.Type) => {
  for (const row of Result.getOrThrow(rows(tx, stream))) {
    const { to, decision } = readSaved(row.body);
    if (to.id === recipient && Decision.guards.accepted(decision)) return to.room;
  }
};

/** Whether these senders may use the room now. */
const mayUse = (tx: Transaction, computer: Computer, room: string, senders: Chain) =>
  Result.flatMap(
    authenticate(tx, SendDoor.bound(computer.project, computer.place, senders), computer, senders),
    (gate) => Result.mapError(gate.check(room, "use"), (cause) => failure("denied", cause)),
  );

/** The accepted send that put this message in a process's inbox. */
const acceptedOf = (tx: Transaction, recipient: typeof Process.Id.Type, id: Program.DeliveryId) => {
  for (const row of Result.getOrThrow(rows(tx, stream))) {
    const { to, decision, send } = readSaved(row.body);
    if (
      to.id === recipient &&
      Decision.guards.accepted(decision) &&
      decision.entry === EntryId.make(id)
    )
      return { to, decision, send };
  }
};

/**
 * Who sent the message behind a deferred use, as it was saved. It says nothing of what that sender may do now, so it is no
 * right to answer or to write, and it stays inside this package. `bind` gives the right to answer.
 *
 * A deferred use can wake without a Step. Recover the original receipt by
 * registration and inbox entry, never by the current command caller or name.
 * `invalid`: the message is not the stored one, or the saved sender, place or project
 * does not match. Trying it again cannot help. `unavailable`: the Ledger failed, or its
 * entries are missing, malformed or do not match the receipt.
 */
export const requestOf = Effect.fnUntraced(
  function* (
    ledger: Ledger["Service"],
    computer: Computer,
    program: string,
    version: string,
    id: Program.DeliveryId,
    input: Schema.Json,
  ) {
    const recipient = yield* ProcessLedger.Recipient;
    if (!recipient) return yield* failure("denied");
    const source = yield* ledger
      .transaction((tx) => {
        const found = acceptedOf(tx, recipient, id);
        const live = found && current(tx, found.to);
        if (!live || live.holder.program !== program || live.holder.version !== version) return;
        const { decision, send } = found;
        const { metadata } = Option.getOrThrow(tx.get(decision.stream, decision.entry));
        return { route: { to: live.to, send }, metadata };
      })
      .pipe(Effect.mapError(unavailable));
    if (!source) return yield* failure("denied");
    const senders = yield* deliveryOf(
      ledger,
      source.route,
      { id, metadata: source.metadata },
      input,
      computer,
    ).pipe(Effect.mapError((cause) => (Schema.is(SendFailed)(cause) ? cause : unavailable(cause))));
    return { recipient, senders, to: source.route.to };
  },
  Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
);

/** What may become of the answer to a deferred use. Read in this order, so a held process without access is held. */
export type Asker = Data.TaggedEnum<{
  /** Nobody waits, and nobody will: drop the answer. The process lost its name, is closing, or holds no such message. */
  Gone: {};
  /** The process may come back: keep the answer, write nothing outside, and look again. Access is judged when it is back. */
  Held: {};
  /** The process is live, and its sender may not use the room now: the request may be ended, and nobody is told. */
  Lost: { readonly message: Schema.Json };
  /** The sender may be answered. `message` is the request as it was saved, with each key the program does not know. */
  Live: { readonly message: Schema.Json };
}>;
export const Asker = Data.taggedEnum<Asker>();

interface Looked {
  readonly asker: Asker;
  /** The process that was asked, and how many of its facts this look has seen. Left out: nobody waits. */
  readonly at?: { readonly process: typeof Process.Name.Type; readonly seen: Revision };
}
const looking = (
  ledger: Ledger["Service"],
  computer: Computer,
  program: { readonly name: string; readonly version: string },
) =>
  Effect.fnUntraced(
    function* (id: Program.DeliveryId) {
      const gone: Looked = { asker: Asker.Gone() };
      const recipient = yield* ProcessLedger.Recipient;
      if (!recipient) return gone;
      const found = yield* ledger.transaction((tx) => {
        const mail = acceptedOf(tx, recipient, id);
        if (!mail) return;
        const { decision } = mail;
        const entry = Option.getOrThrow(tx.get(decision.stream, decision.entry));
        const { type, body, metadata } = entry;
        const address = Option.getOrUndefined(readableAddress(body));
        // A saved entry never changes. One that is no message to this process is none on the next look either.
        if (type !== "addressed" || address?.to.id !== recipient) return;
        const { to, send, message } = address;
        return { route: { to, send }, message, metadata };
      });
      if (!found) return gone;
      const { route, message, metadata } = found;
      const { to } = route;
      const senders = yield* deliveryOf(ledger, route, { id, metadata }, message, computer);
      // Life and access are read together. A process that goes down in between would else pass for one without access.
      const who = (tx: Transaction): Result.Result<Asker, SendFailed> => {
        const saved = resolve(tx, to.name);
        const { holder } = saved;
        const standing = standingOf(saved, recipient);
        if (
          standing === "gone" ||
          holder?.program !== program.name ||
          holder.version !== program.version
        )
          return Result.succeed(Asker.Gone());
        if (standing === "held") return Result.succeed(Asker.Held());
        return Result.match(mayUse(tx, computer, to.room, senders), {
          onFailure: (error) =>
            error.reason === "unavailable"
              ? Result.fail(error)
              : Result.succeed(Asker.Lost({ message })),
          onSuccess: () => Result.succeed(Asker.Live({ message })),
        });
      };
      const looked = yield* ledger.transaction((tx) => {
        const seen = tx.head(ProcessLedger.streamOf(to.name)).revision;
        return Result.map(who(tx), (asker): Looked => ({ asker, at: { process: to.name, seen } }));
      });
      return yield* Effect.fromResult(looked);
    },
    Effect.mapError((cause) => (Schema.is(SendFailed)(cause) ? cause : unavailable(cause))),
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );

/** Reads who waits for the answer to a deferred use of this program. A read that failed is a `SendFailed`, and says nothing. */
export const askers = (...where: Parameters<typeof looking>) => {
  const look = looking(...where);
  return (id: Program.DeliveryId) => Effect.map(look(id), ({ asker }) => asker);
};

/**
 * Reads who waits, as `askers` does, once the process is up or gone. While it is held this waits for that process's own facts to
 * change, and not on a clock, so a hold of days costs no more looks than one of a second. `held` hears its name once.
 */
export const answering = (
  ledger: Ledger["Service"],
  computer: Computer,
  program: { readonly name: string; readonly version: string },
) => {
  const look = looking(ledger, computer, program);
  return Effect.fnUntraced(function* (
    id: Program.DeliveryId,
    held: (process: typeof Process.Name.Type) => Effect.Effect<void> = () => Effect.void,
  ) {
    for (let told = false; ; told = true) {
      const { asker, at } = yield* look(id);
      if (asker._tag === "Gone" || !at) return Asker.Gone();
      const { process, seen } = at;
      if (asker._tag !== "Held") return { ...asker, process };
      if (!told) yield* held(process);
      yield* ledger.wait(ProcessLedger.streamOf(process), seen).pipe(Effect.mapError(unavailable));
    }
  });
};

/** An accepted message to a process of one program. */
export interface Accepted {
  readonly process: typeof Process.Name.Type;
  readonly recipient: typeof Process.Id.Type;
  readonly id: Program.DeliveryId;
}

/**
 * Lists the accepted messages that fit, of each process of this program, whose step can still use a tool: it has not run, or it
 * ended well. Left out are those of a process that is gone, one the process refused to take in or moved past, and one whose step failed. A step
 * that hands a deferred use over and then fails is left out too, though that use goes on: a program that can do so needs its own
 * record of it. It says nothing of access or life, which `askers` reads.
 */
export const acceptedOn = (
  ledger: Ledger["Service"],
  {
    name,
    version,
    program,
  }: { readonly name: string; readonly version: string; readonly program: Program.Any },
) =>
  Effect.fnUntraced(
    function* (fits: (message: Schema.Json) => boolean) {
      const found = yield* ledger.transaction((tx) => {
        const known = new Map<string, ReturnType<typeof resolve>>();
        return Result.getOrThrow(rows(tx, stream)).flatMap((row) => {
          const { to, decision } = readSaved(row.body);
          if (decision._tag !== "accepted" || !to.id) return [];
          const saved = known.get(to.name) ?? resolve(tx, to.name);
          known.set(to.name, saved);
          const { holder } = saved;
          if (
            standingOf(saved, to.id) === "gone" ||
            holder?.program !== name ||
            holder.version !== version
          )
            return [];
          const mail = Option.getOrThrow(tx.get(decision.stream, decision.entry));
          if (!fits(readAddress(mail.body).message) || Option.isSome(tx.get(refusals, row.id)))
            return [];
          const id = Program.DeliveryId.make(decision.entry);
          const owner = holder.parent?.id;
          const source = {
            name: to.name,
            id: to.id,
            version,
            program,
            ...(owner ? { owner } : {}),
          };
          return [
            {
              accepted: { process: to.name, recipient: to.id, id },
              place: decision.revision,
              journal: ProcessLedger.observation(tx, source, undefined, "history"),
            },
          ];
        });
      });
      const open: Accepted[] = [];
      for (const { accepted, place, journal } of found) {
        const { id } = accepted;
        const over = Option.exists(
          yield* journal,
          ({ inputs, busy, turns, ignored }) =>
            // After a crash a job can move past a message with no refusal saved, since its take was saved before.
            ignored.has(place) ||
            (inputs.some(({ input }) => input.id === id) &&
              !busy.has(id) &&
              !turns.some(({ answer }) => answer.cmd.id === id)),
        );
        if (!over) open.push(accepted);
      }
      return open;
    },
    Effect.mapError((cause) => (Schema.is(SendFailed)(cause) ? cause : unavailable(cause))),
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );

/** A process a message was sent to, by any version of its program. */
export interface Receiver {
  readonly name: typeof Process.Name.Type;
  readonly id: typeof Process.Id.Type;
  readonly standing: ReturnType<typeof standingOf>;
  /** What it was started with. */
  readonly args: Schema.Json | undefined;
  /** What its journal holds, or none when its version is not the one asked with: then its journal cannot be read here. */
  readonly journal: ReturnType<typeof ProcessLedger.observation>;
}
/** One message, accepted or still waiting to be. */
interface Message {
  readonly to: Receiver;
  readonly issuer: typeof Process.Id.Type;
  /**
   * A `wake` holds nothing, whoever sent it: what it makes its program do is for that program to say. Anything else is a `request`. A waiting
   * message is known by its digest alone, which is read outside the transaction.
   */
  readonly kind: Effect.Effect<"wake" | "request", SendFailed>;
}
/** One accepted message, whatever became of it. */
export interface Sent extends Message {
  readonly id: Program.DeliveryId;
  /** Its process turned it away before any step of it ran, and always will. */
  readonly refused: boolean;
}

/**
 * Every message to a process of this program that its sender saved as accepted, and each one that still waits to be. Unlike `acceptedOn`
 * it leaves none out: a process of another version, one whose step failed and one that moved past a message can each still have work
 * under way. So the caller lists what is surely over, and never what may still come. What a process sent itself, as the host's
 * answers are, is no request and is left out. A wake is in the list and says that it is one. All of it comes from the one transaction it is
 * given.
 */
export const sentTo = (
  tx: Transaction,
  {
    name,
    version,
    program,
  }: { readonly name: string; readonly version: string; readonly program: Program.Any },
) => {
  const receivers = new Map<string, Receiver | undefined>();
  const receiverOf = (to: Destination) => {
    const key = JSON.stringify([to.name, to.id]);
    if (receivers.has(key)) return receivers.get(key);
    const saved = resolve(tx, to.name, to.id);
    const start = to.id === undefined ? saved.holder : saved.original;
    if (!start) throw new Error("a message was sent to a process that never started");
    const { id, args, parent } = start;
    const source = {
      name: to.name,
      id,
      version,
      program,
      ...(parent?.id ? { owner: parent.id } : {}),
    };
    const receiver: Receiver | undefined =
      start.program === name
        ? {
            name: to.name,
            id,
            standing: standingOf(saved, id),
            args,
            journal:
              start.version === version
                ? ProcessLedger.observation(tx, source, undefined, "history")
                : Effect.succeedNone,
          }
        : undefined;
    receivers.set(key, receiver);
    return receiver;
  };
  const sent: Sent[] = [];
  for (const row of Result.getOrThrow(rows(tx, stream))) {
    const { to, decision, send } = readSaved(row.body);
    if (decision._tag !== "accepted" || send.issuer === to.id) continue;
    const receiver = receiverOf(to);
    if (!receiver) continue;
    const id = Program.DeliveryId.make(decision.entry);
    const refused = Option.isSome(tx.get(refusals, row.id));
    const { message } = readAddress(
      Option.getOrThrow(tx.get(decision.stream, decision.entry)).body,
    );
    const kind = Effect.succeed(
      wakes.some((own) => Equal.equals(message, own)) ? ("wake" as const) : ("request" as const),
    );
    sent.push({ to: receiver, id, issuer: send.issuer, refused, kind });
  }
  const held: Message[] = [];
  for (const row of Result.getOrThrow(rows(tx, waiting))) {
    const { fingerprint, ...request } = readClaim(row.body);
    const { to, send } = request;
    if (send.issuer === to.id || Option.isSome(tx.get(stream, row.id))) continue;
    const receiver = receiverOf(to);
    if (!receiver) continue;
    const kind = Effect.forEach(wakes, (message) => digest({ ...request, message })).pipe(
      Effect.map((prints) => (prints.includes(fingerprint) ? "wake" : "request")),
      Effect.mapError(unavailable),
    );
    held.push({ to: receiver, issuer: send.issuer, kind });
  }
  return { sent, held };
};
