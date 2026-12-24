import { type LineHost, type Range, read as parse, type Reply } from "@kalfa/fabsh";
import { Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, type Transaction } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import {
  type Array,
  Clock,
  Context,
  type Duration,
  Effect,
  Equal,
  Fiber,
  Result,
  Schema,
} from "effect";

import { door as permissions, readersOf } from "./Access.ts";
import type { Link } from "./Connection.ts";
import { type Fabsh, isBare, lacks, theirs, theProjects } from "./Fabsh.ts";
import type { ProjectHost } from "./Gateway.ts";
import { oversize } from "./MessageSize.ts";
import { pauses } from "./Pause.ts";
import { postClient } from "./Posts.ts";
import { access, ConnectionFailed, storage, trust } from "./ProjectFile.ts";
import type { Read } from "./Read.ts";
import { localItem, Query, type Snapshot } from "./Requests.ts";
import type { Rooms } from "./RoomFlow.ts";
import {
  RoomOutcome,
  Chosen,
  type Outcome,
  Operation,
  type Binding,
  Call,
  fingerprint,
  mail,
  Owner,
  type Picked,
  validDecision,
  type Submission,
} from "./RoutingLedger.ts";
import { commands, Decision, failure, keyOf, SendFailed, tooLarge } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { changes, layout, rows, strict } from "./TreeLedger.ts";
import {
  type Ending,
  type Launch,
  programsOf,
  type Requests,
  sentStarts,
  type Waiting,
  waitingRequests,
} from "./Waiting.ts";
import { stamped } from "./Writers.ts";

const State = Schema.TaggedUnion({
  waiting: { owner: Owner },
  decided: { decision: Decision },
  stopped: { reason: ConnectionFailed.fields.reason },
});
type State = typeof State.Type;
type Chain = Array.NonEmptyReadonlyArray<Sender>;
type To = Call["to"];
interface Settings {
  readonly build?: Schema.Json;
  readonly ledger: Ledger["Service"];
  readonly computer: {
    project: Binding["project"];
    place: To["computer"];
    messageBytes?: number;
  };
  readonly root: Binding["root"];
  readonly programs: readonly Program.Any[];
  readonly rooms?: Rooms;
  readonly senders: Chain;
  readonly inputs?: readonly To[];
  readonly outgoingOnly?: boolean;
  readonly mounts?: readonly { readonly path: string; readonly binding: Binding }[];
  readonly binding?: Binding;
  readonly host?: ProjectHost;
}

const reason = (cause: SendFailed) =>
  cause.reason === "unavailable" ? storage(cause) : access(cause);
const unavailable = (cause: unknown) => failure("unavailable", cause);
// The project could not read its own storage, which says nothing about access.
const unanswered = (answer: { readonly reason: string }) =>
  answer.reason === "unavailable" ? storage() : access();
// Project membership was checked on the project. The receiving computer
// applies its own current tree and grants to the original contributors.
export const localDoor = (project: Binding["project"], place: To["computer"], chain: Chain) =>
  SendDoor.of((tx) =>
    Result.gen(function* () {
      const state = layout();
      for (const row of yield* changes(tx)) yield* state.advance(row, project);
      return {
        project,
        computer: place,
        senders: chain,
        gate: permissions(state.view, state.grants, readersOf(chain)),
      };
    }),
  );

export function routing(settings: Settings) {
  const { ledger, root, computer, programs, rooms, host } = settings;
  const senders = structuredClone(settings.senders);
  const agent = Sender.guards.agent(senders[0]) ? { agent: senders[0] } : {};
  const inputs = structuredClone(settings.inputs ?? []);
  const mounts = structuredClone(settings.mounts ?? []);
  const { project, place } = computer;
  const self = settings.binding
    ? Owner.cases.personal.make(structuredClone(settings.binding))
    : Owner.cases.project.make({ project, root });
  const raw = Context.make(Ledger, ledger);
  const saved = mail(ledger);
  const writer = Effect.map(Effect.scoped(stamped(raw, senders, settings.build)), ({ runner }) =>
    mail(runner),
  );
  const waits = waitingRequests(
    ledger,
    Effect.map(Effect.scoped(stamped(raw, senders, settings.build)), ({ runner }) => runner),
    root,
    senders,
  );
  const starts = sentStarts();
  /** The starts an earlier run sent and got no receipt for. They go out again when the connection is back. */
  const restoreStarts = Effect.gen(function* () {
    const outgoing = yield* saved.pending("outgoing");
    const now = yield* Clock.currentTimeMillis;
    for (const { call, decision, source } of outgoing.values())
      if (!decision && source !== undefined && own(call)) starts.left(call, source, now);
  });
  let stopped: ConnectionFailed["reason"] | undefined;
  const mount = Effect.fnUntraced(function* (path: string) {
    const found = mounts.filter((m) => m.path === path);
    const target = found[0]?.binding;
    if (
      found.length !== 1 ||
      !target ||
      target.project !== project ||
      target.root !== self.root ||
      !path.startsWith("/users/" + target.sender.actsFor + "/computers/") ||
      !path.split("/")[4] ||
      path.split("/").length !== 5
    )
      return yield* failure("invalid");
    return Owner.cases.personal.make(target);
  });
  const local = (chain: Chain) => localDoor(project, place, chain);
  const door = host ? SendDoor.bound(project, place, senders) : local(senders);
  const authenticate = Effect.gen(function* () {
    const service = yield* SendDoor;
    const current = yield* ledger
      .transaction((tx) => service(tx))
      .pipe(Effect.mapError(unavailable));
    if (
      Result.isFailure(current) ||
      current.success.project !== project ||
      current.success.computer !== place ||
      !Equal.equals(current.success.senders, senders)
    )
      return yield* failure("unauthenticated");
    return service;
  });
  const admit = Effect.fnUntraced(function* (
    call: Call,
    check: SendDoor["Service"],
    exposed = true,
  ) {
    const { runner } = yield* Effect.scoped(stamped(raw, call.senders, settings.build));
    return yield* commands(runner, computer, call.senders, programs, call.send.issuer, raw, rooms)
      .admit(call.to, call.send.local, call.message, undefined, exposed)
      .pipe(Effect.provideService(SendDoor, check));
  });
  const state = (call: Call, decision?: typeof Decision.Type): State =>
    decision
      ? { _tag: "decided", decision }
      : stopped
        ? { _tag: "stopped", reason: stopped }
        : { _tag: "waiting", owner: call.owner };
  const own = (call: Call) =>
    Equal.equals(call.origin, self) && Equal.equals(call.senders, senders);
  const get = Effect.fnUntraced(function* (send: Call["send"]) {
    const item = (yield* saved.pending("outgoing")).get(keyOf(send));
    if (!item || !own(item.call)) return yield* failure("denied");
    return item;
  });
  const status = Effect.fnUntraced(function* (local: Program.DeliveryId) {
    const proof = yield* authenticate;
    const item = yield* get({ issuer: root, local });
    if (!item.decision && (host || Equal.equals(item.call.owner, self))) {
      const answer = yield* host && !Equal.equals(item.call.owner, self)
        ? host.forward(item.call)
        : admit(item.call, proof);
      if (answer._tag !== "pending") {
        yield* (yield* writer).put("answers", { call: item.call, decision: answer });
        return state(item.call, answer);
      }
    }
    return state(item.call, item.decision);
  });
  const send = Effect.fnUntraced(function* (owner: Owner, request: Omit<Submission, "agent">) {
    const proof = yield* authenticate;
    const { local, to, message } = request;
    const call = yield* Schema.decodeUnknownEffect(
      Call,
      strict,
    )(
      structuredClone({ origin: self, owner, send: { issuer: root, local }, senders, to, message }),
    ).pipe(Effect.mapError((cause) => failure("invalid", cause)));
    if (owner.project !== project || owner.root !== self.root) return yield* failure("invalid");
    const large = oversize(message, settings.computer.messageBytes);
    if (large !== undefined && !(yield* saved.pending("outgoing")).has(keyOf(call.send)))
      return yield* tooLarge(large);
    const out = yield* writer;
    yield* out.put("outgoing", { call });
    const old = yield* get(call.send);
    if (old.decision) return state(call, old.decision);
    const answer = Equal.equals(owner, self)
      ? yield* admit(call, proof)
      : host
        ? yield* host.forward(call)
        : undefined;
    if (!answer || answer._tag === "pending") return state(call);
    yield* out.put("answers", { call, decision: answer });
    return state(call, answer);
  });
  const verify = (link: Link) =>
    Equal.equals(self, Owner.cases.personal.make(link.binding)) &&
    root === link.binding.issuer &&
    project === link.binding.project;
  const submit = Effect.fnUntraced(function* (link: Link, call: Call, source?: string) {
    const { to, message, send, owner } = call;
    const answer = yield* link.exchange(
      call.checked
        ? {
            _tag: "commit",
            send,
            fingerprint: fingerprint(call),
            ...(source !== undefined ? { source } : {}),
            ...agent,
          }
        : {
            _tag: "route",
            owner,
            request: {
              to,
              message,
              local: send.local,
              ...agent,
            },
          },
    );
    if (answer._tag === "failed") return yield* unanswered(answer);
    if (answer._tag === "pending") return state(call);
    if (!Schema.is(Decision)(answer) || !validDecision(call, answer)) return yield* trust();
    yield* (yield* writer).put("answers", { call, decision: answer }).pipe(Effect.mapError(reason));
    if (answer._tag === "refused")
      starts.refuse(keyOf(send), answer.reason === "denied" ? "denied" : "invalid");
    return state(call, answer);
  });
  const sending = new Set<string>();
  const posts = (link: Link) => {
    const client = postClient(
      ledger,
      self,
      senders,
      (op) =>
        Effect.gen(function* () {
          if (!verify(link)) return yield* failure("unauthenticated");
          const result = yield* link.exchange({ ...op, ...agent }).pipe(
            Effect.mapError(
              (cause) =>
                new SendFailed({
                  reason: cause.reason === "temporary" ? "unavailable" : "unauthenticated",
                  connection: cause,
                }),
            ),
          );
          if (result._tag === "failed") return yield* failure(result.reason);
          if (!Schema.is(RoomOutcome)(result))
            return yield* new SendFailed({ reason: "invalid", connection: trust() });
          return result;
        }),
      Effect.map(Effect.scoped(stamped(raw, senders, settings.build)), ({ runner }) => runner),
      settings.computer.messageBytes,
      sending,
    );
    return {
      ...client,
      /** The reply also says which of this computer's starts it answers. */
      followJobs: Effect.fnUntraced(function* (query: Parameters<typeof client.followJobs>[0]) {
        const open = starts.open(query.read);
        const reply = yield* client.followJobs({ ...query, open });
        starts.heard(reply);
        return reply;
      }),
    };
  };
  type Typed = Pick<Parameters<LineHost["Service"]["prepare"]>[0], "source" | "entry">;
  const pausing = ({ source, entry }: Typed) => {
    const node = parse(source, entry).nodes[0];
    return node?._tag === "control" && (node.action === "pause" || node.action === "resume");
  };
  /** These say at once that they were not sent. The other lines keep waiting for an answer. */
  const tellsOffline = (line: Typed) => {
    const tag = parse(line.source, line.entry).nodes[0]?._tag;
    return tag === "input" || tag === "edge" || tag === "disconnect" || pausing(line);
  };
  // Lines whose own prompt waits for the reply, or has a pause or a resume answered. It hears that answer itself.
  const answering = new Set<EntryId>();
  const requests: Requests = {
    list: waits.list,
    cancel: waits.cancel,
    lines: Effect.fnUntraced(function* (path, read, prompt) {
      return [...(yield* waits.lines(path, read, prompt)), ...starts.lines(read, prompt)];
    }),
    /** The launches of this prompt that waited and have left since, so it can say how they started. */
    sent: (prompt) =>
      Effect.gen(function* () {
        const left = (yield* waits.list).flatMap(({ prompt: from, ending }) =>
          from === prompt && ending?._tag === "dispatched" ? [keyOf(ending.send)] : [],
        );
        if (!left.length) return [];
        const outgoing = yield* saved.pending("outgoing");
        return left.flatMap((key) => {
          const call = outgoing.get(key)?.call;
          return call?.checked ? [{ send: call.send, checked: call.checked }] : [];
        });
      }),
  };
  const outgoingControls = "os/outgoing-controls";
  const Remote = Schema.Struct({ reference: EntryId, line: Operation.cases.prepareControl });
  const restore = Schema.decodeUnknownSync(Remote, strict);
  const remember = Effect.fnUntraced(function* (
    r: typeof Remote.Type,
    type: "control" | "offered" | "finished",
  ) {
    const { runner } = yield* Effect.scoped(stamped(raw, senders, settings.build));
    const key = type === "control" ? r.reference : child(EntryName.make(type), r.reference);
    yield* runner.append(outgoingControls, key, { type, body: r }).pipe(Effect.mapError(storage));
  });
  const readOutstanding = (tx: Transaction) => {
    const found = new Map<EntryId, { item: typeof Remote.Type; offered: boolean }>();
    const finished = new Map<EntryId, typeof Remote.Type>();
    for (const row of Result.getOrThrow(rows(tx, outgoingControls))) {
      const item = restore(row.body);
      if (!Equal.equals(row.metadata.identity, { _tag: "stamped", senders })) continue;
      const { reference } = item;
      if (row.type === "control" && reference === row.id) {
        found.set(reference, { item, offered: false });
        continue;
      }
      if (
        (row.type !== "offered" && row.type !== "finished") ||
        row.id !== child(EntryName.make(row.type), reference)
      )
        throw new Error("invalid outgoing control");
      // A background read may have started before the foreground returned the question.
      if (row.type === "offered" && Equal.equals(finished.get(reference), item)) continue;
      const pending = found.get(reference);
      if (!pending || !Equal.equals(pending.item, item))
        throw new Error("unmatched outgoing control");
      if (row.type === "offered") pending.offered = true;
      else {
        found.delete(reference);
        finished.set(reference, pending.item);
      }
    }
    return [...found.values()];
  };
  const outstanding = ledger
    .transaction((tx) => Result.try(() => readOutstanding(tx)))
    .pipe(Effect.flatMap(Effect.fromResult), Effect.mapError(storage));
  const resume = Effect.fnUntraced(function* (link: Link) {
    for (const { item, offered } of yield* outstanding) {
      const known = yield* link.exchange({
        _tag: "readControl",
        reference: item.reference,
        ...agent,
      });
      const answer =
        known._tag !== "controlPrepared"
          ? known
          : yield* link.exchange({
              _tag: "decideControl",
              reference: item.reference,
              ...agent,
            });
      if (answer._tag !== "controlReply") continue;
      if (answer.reply._tag === "confirmationRequired" && answer.reply.question) {
        if (!offered) yield* remember(item, "offered");
      } else if (offered || answer.reply._tag === "ended") {
        // An earlier question has been consumed or superseded. A missing
        // question is not a second refusal of the line that answered it.
        yield* remember(item, "finished");
      }
    }
  });
  const ask = (
    link: Link,
    { prompt, path, line }: Pick<Launch, "prompt" | "path" | "line">,
    pin: Read,
  ) =>
    link.exchange({
      _tag: "prepare",
      keep: true,
      reasons: true,
      names: true,
      hosts: true,
      waits: true,
      services: true,
      prompt,
      pin,
      path,
      line,
      ...agent,
    });
  /** The checked call the project prepared for this very line, or nothing when the answer is not one. */
  const preparedCall = (result: Outcome, line: Launch["line"]) =>
    result._tag === "prepared" &&
    own(result.call) &&
    result.call.checked &&
    Owner.guards.project(result.call.owner) &&
    result.call.owner.root === self.root &&
    result.call.owner.project === project &&
    Equal.equals(result.call.checked.to, result.call.to) &&
    Equal.equals(result.call.checked.message, result.call.message) &&
    result.call.sourceHash === fingerprint(line.source) &&
    result.call.send.local === line.id
      ? { call: result.call, checked: result.call.checked }
      : undefined;
  /**
   * Asks the project about a launch that waits. A launch goes only to the room, with the access and on the versions its asker had when
   * they typed it. Anything else ends it here, and typing the line again is the new consent.
   */
  const ready = Effect.fnUntraced(function* (link: Link, item: Waiting) {
    const { reference, room, selections, line } = item;
    const end = (ending: Ending) => waits.end(reference, ending);
    if (item.ending) return item;
    if (room === "unknown" || selections === "unknown") return yield* end({ _tag: "uncertain" });
    const result = yield* ask(link, item, room).pipe(
      Effect.tapError(() => Effect.sync(() => waits.roomless.delete(reference))),
    );
    if (result._tag === "pending") {
      waits.roomless.add(reference);
      return item;
    }
    if (result._tag === "failed") {
      if (result.reason === "unavailable") return item;
      return yield* end(
        result.reason === "conflict"
          ? { _tag: "changed" }
          : { _tag: "refused", why: result.reason === "invalid" ? "invalid" : "denied" },
      );
    }
    if (result._tag === "launchRefused") {
      if ("lacking" in result) return yield* end({ _tag: "refused", why: result.lacking });
      const { reason } = result;
      return yield* end(
        reason === "changed" || reason === "ended"
          ? { _tag: "changed" }
          : { _tag: "refused", why: reason },
      );
    }
    const prepared = preparedCall(result, line);
    if (!prepared) return yield* trust();
    const { call, checked } = prepared;
    if (!Equal.equals(checked.room, room)) return yield* end({ _tag: "changed" });
    for (const { source } of checked.selections) {
      const { registration, version } = source;
      const saved = selections.find((s) => s.registration === registration);
      if (!saved) return yield* end({ _tag: "uncertain" });
      if (saved.version !== version || saved.room !== source.room)
        return yield* end({ _tag: "changed", program: source.name });
    }
    return { reference, call };
  });
  /** Saves that the launch left, and only then lets it leave. A cancel that was first stands. */
  const leave = Effect.fnUntraced(function* (reference: EntryId, call: Call, source: string) {
    const { check, with: beside } = waits.dispatch(reference);
    yield* (yield* writer).put("outgoing", { call, source }, check, beside);
    starts.left(call, source, yield* Clock.currentTimeMillis);
  });
  const settle = Effect.fnUntraced(function* (link: Link) {
    for (const item of yield* waits.list) {
      if (item.ending) continue;
      const next = yield* ready(link, item);
      if (!("call" in next)) continue;
      yield* leave(next.reference, next.call, item.line.source).pipe(
        Effect.catchIf(
          (cause) => cause.reason === "conflict",
          () => Effect.void,
        ),
      );
    }
  });
  const sync = Effect.fnUntraced(
    function* (link: Link) {
      if (!verify(link)) return yield* trust();
      stopped = undefined;
      yield* resume(link);
      yield* posts(link).sync.pipe(Effect.mapError((cause) => cause.connection ?? reason(cause)));
      yield* settle(link);
      const outgoing = yield* saved.pending("outgoing");
      for (const { call, decision, source } of outgoing.values()) {
        if (decision || !own(call)) continue;
        if (Equal.equals(call.owner, self)) {
          if (settings.outgoingOnly) continue;
          const result = yield* admit(call, door);
          if (result._tag !== "pending")
            yield* (yield* writer).put("answers", { call, decision: result });
        } else yield* submit(link, call, source);
      }
      if (settings.outgoingOnly) return;
      const incoming = yield* link.exchange({ _tag: "receive" });
      if (incoming._tag === "failed") return yield* unanswered(incoming);
      if (incoming._tag !== "deliver") return yield* trust();
      for (const call of incoming.calls) {
        if (
          !Equal.equals(call.owner, self) ||
          call.origin.project !== project ||
          call.origin.root !== self.root ||
          call.checked ||
          call.to.computer !== place ||
          call.send.issuer !==
            Owner.match(call.origin, { project: (o) => o.root, personal: (o) => o.issuer }) ||
          (Owner.guards.personal(call.origin) &&
            !Equal.equals(call.senders.at(-1), call.origin.sender))
        )
          return yield* trust();
        const exposed =
          inputs.some((to) => Equal.equals(to, call.to)) &&
          !/^(?:steps|unnamed|rooms)\//u.test(call.to.name) &&
          (!rooms || (yield* rooms.publicActor(call.to)));
        const decision = yield* admit(call, local(call.senders), exposed);
        if (decision._tag === "pending") continue;
        const ack = yield* link.exchange({ _tag: "complete", call, decision });
        if (ack._tag === "failed") return yield* unanswered(ack);
        if (!Equal.equals(ack, decision)) return yield* trust();
      }
    },
    Effect.catchTag("SendFailed", (cause) => Effect.fail(reason(cause))),
  );
  let last = "";
  const serve = Effect.fnUntraced(function* (
    link: Link,
    delay: Duration.Duration,
    output: (line: string) => Effect.Effect<void>,
  ) {
    yield* restoreStarts.pipe(Effect.mapError(reason));
    starts.connection(true);
    const work = yield* Effect.forkScoped(
      Effect.gen(function* () {
        for (;;) {
          yield* sync(link);
          const waiting = new Set<string>();
          for (const { call, decision } of (yield* saved
            .pending("outgoing")
            .pipe(Effect.mapError(reason))).values()) {
            if (!decision && own(call))
              waiting.add(
                Owner.match(call.owner, {
                  project: () => "the project",
                  personal: (o) => o.issuer,
                }),
              );
          }
          const next = [...waiting].join(", ");
          if (last !== next && next) yield* output("Waiting for " + next + ".");
          last = next;
          yield* Effect.sleep(delay);
        }
      }),
    );
    return yield* Effect.raceFirst(Fiber.join(work), link.serve).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          waits.roomless.clear();
          starts.connection(false);
        }),
      ),
    );
  });
  const stop = (error: ConnectionFailed) => {
    stopped = error.reason;
  };
  const remote = (
    link: Link,
  ): NonNullable<Fabsh["remote"]> & {
    readonly inspect: NonNullable<NonNullable<Fabsh["remote"]>["inspect"]>;
    readonly requests: Requests;
    readonly posts: ReturnType<typeof posts>;
  } => {
    const fault = {
      _tag: "refused",
      fault: {
        code: "denied",
        range: { start: 0, end: 0 },
        related: [],
        explanation: theirs,
      },
    } as const;
    const missing = {
      ...fault,
      fault: {
        ...fault.fault,
        code: "NoProcess",
        explanation: "No such job in this room. Check the name and try again.",
      },
    } as const;
    // The project does nothing before the laptop has its first answer, so a line that got none was not sent.
    const offline = {
      ...fault,
      fault: { ...fault.fault, code: "offline", explanation: "Offline · nothing sent" },
    } as const;
    const another = (range: Range): Reply => ({
      _tag: "refused",
      fault: {
        code: "conflict",
        range,
        related: [],
        explanation: "This request already has another line.",
      },
    });
    const show = (value: Outcome, line?: (typeof Remote.Type)["line"]): Reply => {
      if (value._tag === "failed" && value.reason === "unavailable") return { _tag: "pending" };
      if (value._tag === "lineRefused") {
        const { _tag, ...why } = value;
        const code = why.code === "unknown-actor" ? "NoProcess" : why.code;
        return { _tag: "refused", fault: { ...why, code, related: [] } };
      }
      if (value._tag !== "controlReply") return fault;
      const answer = value.reply;
      if (answer._tag === "accepted") return { ...answer, stream: pauses };
      if (answer._tag !== "refused") return answer;
      if (answer.reason === "NoProcess") return missing;
      const why = answer.reason === "denied" && line && theProjects(line, line.pin);
      return {
        ...fault,
        fault: {
          ...fault.fault,
          code: answer.reason,
          explanation: why || fault.fault.explanation,
        },
      };
    };
    const recovered = Effect.fnUntraced(function* (
      pin: (typeof Remote.Type)["line"]["pin"],
      questions: boolean,
    ) {
      if (!verify(link)) return yield* failure("denied");
      const replies: { item: typeof Remote.Type; reply: Reply }[] = [];
      const pending = yield* outstanding.pipe(Effect.mapError(unavailable));
      for (const { item, offered } of pending) {
        if (offered !== questions) continue;
        if (!Equal.equals(item.line.pin, pin)) continue;
        const current = yield* link
          .exchange({
            _tag: "readControl",
            reference: item.reference,
            ...agent,
          })
          .pipe(
            Effect.mapError((connection) => new SendFailed({ reason: "unavailable", connection })),
          );
        if (current._tag !== "controlReply") continue;
        const reply = show(current, item.line);
        replies.push({ item, reply });
      }
      return replies;
    });
    const uncertain = new Set<Program.DeliveryId>();
    // What a pause or a resume came to, for as long as this prompt is open. One whose line was refused at once is not here.
    const settled = new Map<EntryId, { item: typeof Remote.Type; reply: Reply }>();
    // What the project said each name a prompt imported stands for, for the launch that finds no connection.
    const known = new Map<string, Picked>();
    const picking = (...key: readonly [prompt: string, room: string, name: string]) =>
      JSON.stringify(key);
    const knownFor = ({ prompt, line }: Pick<Launch, "prompt" | "line">) => {
      const found = programsOf(line).map((name) => {
        const choice = line.choices.find((c) => c.name === name);
        return choice && known.get(picking(prompt, choice.room, name));
      });
      return found.every((one) => one !== undefined) ? found : ("unknown" as const);
    };
    const launch = Effect.fnUntraced(function* (
      asked: Pick<Launch, "prompt" | "path" | "line">,
      range: Range,
      pin: Read | undefined,
    ): Effect.fn.Return<
      Reply | { _tag: "dispatch"; request: Schema.Json },
      ConnectionFailed | SendFailed
    > {
      const { line } = asked;
      const before = yield* waits.find(asked);
      if (before) {
        if (before.path !== asked.path || !Equal.equals(before.line, line)) return another(range);
        const next = yield* ready(link, before).pipe(
          Effect.catchTag("ConnectionFailed", (cause) =>
            cause.reason === "temporary" ? Effect.succeed(before) : Effect.fail(cause),
          ),
        );
        const { reference } = next;
        // A launch that left is asked about again under its own send, which gets the saved receipt or refusal.
        const send =
          "ending" in next && next.ending?._tag === "dispatched" ? next.ending.send : undefined;
        const call = "call" in next ? next.call : send && (yield* get(send)).call;
        if (!call) return "call" in next ? fault : waits.reply(next, range);
        return {
          _tag: "dispatch",
          request: { routed: { call, source: line.source, waited: reference } },
        };
      }
      // Without the room there is nothing to ask for, so the launch only waits.
      const result = pin
        ? yield* ask(link, asked, pin).pipe(
            Effect.catchTag("ConnectionFailed", (cause) =>
              cause.reason === "temporary" ? Effect.succeed(undefined) : Effect.fail(cause),
            ),
          )
        : undefined;
      if (!result || result._tag === "pending") {
        // A line that left before it had to wait is asked about again. It never waits, so nobody can cancel it.
        const left = [...(yield* saved.pending("outgoing")).values()].find(
          ({ call }) => own(call) && !!call.checked && call.send.local === line.id,
        );
        if (left)
          return left.source === line.source
            ? {
                _tag: "dispatch",
                request: { routed: { call: left.call, source: line.source } },
              }
            : another(range);
        // A bare name waits only once the project said which program it means.
        const node = parse(line.source, line.entry).nodes[0];
        if (node?._tag === "start" && isBare(line, node) && !Schema.is(Chosen)(result))
          return fault;
        const kept = yield* waits.save({
          ...asked,
          room: pin ?? "unknown",
          selections: result && Schema.is(Chosen)(result) ? result.selections : knownFor(asked),
        });
        if (result) waits.roomless.add(kept.reference);
        return waits.reply(kept, range);
      }
      if (result._tag === "confirmationRequired") return result;
      if (result._tag === "launchRefused")
        return "lacking" in result
          ? lacks(result.lacking, range)
          : result.reason === "changed"
            ? { _tag: "confirmationRequired" }
            : fault;
      const prepared = preparedCall(result, line);
      if (!prepared || !Equal.equals(prepared.checked.room, pin)) return fault;
      return {
        _tag: "dispatch",
        request: { routed: { call: prepared.call, source: line.source } },
      };
    });
    return {
      requests,
      posts: posts(link),
      inspect: Effect.fnUntraced(function* (input): Effect.fn.Return<Snapshot, SendFailed> {
        const query = yield* Schema.decodeUnknownEffect(
          Query,
          strict,
        )(input).pipe(Effect.mapError((cause) => failure("invalid", cause)));
        if (
          !verify(link) ||
          query.read.project !== project ||
          !Equal.equals(query.read.readers, readersOf(senders))
        )
          return yield* failure("unauthenticated");
        const outgoing = yield* saved.pending("outgoing");
        const local = [...outgoing.values()].flatMap(({ call, decision, source }) =>
          !decision && own(call) && Owner.guards.project(call.owner)
            ? localItem(query, call, source)
            : [],
        );
        const unsent = yield* waits.unsent(query.read, query.job);
        const result = yield* link
          .exchange({ _tag: "inspect", ...query, ...agent })
          .pipe(Effect.result);
        if (Result.isFailure(result)) {
          const connection = result.failure;
          if (connection.reason === "temporary")
            return { local, team: [], jobs: [], available: false, unsent };
          return yield* new SendFailed({ reason: "unauthenticated", connection });
        }
        const reply = result.success;
        if (reply._tag === "failed") return yield* failure(reply.reason);
        if (reply._tag !== "requests") return yield* failure("invalid");
        return { ...reply.snapshot, local, unsent };
      }),
      confirmations: (pin) =>
        recovered(pin, true).pipe(
          Effect.map((items) =>
            items.flatMap(({ reply }) =>
              reply._tag === "confirmationRequired" && reply.question ? [reply.question] : [],
            ),
          ),
        ),
      notices: (pin) =>
        Effect.gen(function* () {
          if (!verify(link)) return yield* failure("denied");
          const result = yield* link
            .exchange({ _tag: "readNotices", pin, ...agent })
            .pipe(
              Effect.mapError(
                (connection) => new SendFailed({ reason: "unavailable", connection }),
              ),
            );
          if (result._tag !== "notices")
            return yield* failure(result._tag === "failed" ? result.reason : "invalid");
          const items = [...result.items];
          const now = yield* recovered(pin, false);
          for (const found of now) {
            if (!pausing(found.item.line) || found.reply._tag === "pending") continue;
            if (answering.has(found.item.reference)) continue;
            settled.set(found.item.reference, found);
            yield* remember(found.item, "finished").pipe(Effect.mapError(unavailable));
          }
          const landed = [...settled.values()].filter(({ item }) =>
            Equal.equals(item.line.pin, pin),
          );
          for (const { item, reply } of [...landed, ...now.filter((n) => !pausing(n.item.line))]) {
            const node = parse(item.line.source, item.line.entry).nodes[0];
            const lines =
              reply._tag === "accepted" && node?._tag === "control"
                ? [(node.action === "resume" ? "Resumed @" : "Paused @") + node.actor.text + "."]
                : reply._tag === "refused"
                  ? [item.line.source + " · " + reply.fault.explanation]
                  : reply._tag === "ending"
                    ? ["Ending @" + reply.name + "."]
                    : [];
            for (const text of lines)
              items.push({
                id: JSON.stringify([item.reference, text]),
                actor: readersOf(senders)[0].id,
                text,
              });
          }
          return items;
        }),
      starts: Effect.fnUntraced(function* (read, keys) {
        if (!verify(link)) return yield* failure("unauthenticated");
        const reply = yield* link.exchange({ _tag: "starts", read, keys, ...agent }).pipe(
          Effect.mapError(
            (connection) =>
              new SendFailed({
                reason: connection.reason === "temporary" ? "unavailable" : "unauthenticated",
                connection,
              }),
          ),
        );
        if (reply._tag === "failed") return yield* failure(reply.reason);
        // The reply must answer this read and these sends, in this order.
        if (
          reply._tag !== "starts" ||
          !Equal.equals(reply.read, read) ||
          !Equal.equals(
            reply.reports.map(({ send }) => send),
            keys,
          )
        )
          return yield* failure("invalid");
        return reply.reports;
      }),
      prepare: (prompt, path, line, pin) =>
        Effect.gen(function* () {
          if (!verify(link)) return fault;
          const { nodes } = parse(line.source, line.entry);
          const node = nodes[0];
          if (node?._tag === "control") {
            const ends = node.action === "stop" || node.action === "kill";
            if (uncertain.has(line.id)) return { _tag: "confirmationRequired" } as const;
            if (!pin) return fault;
            const request = Operation.cases.prepareControl.make({
              pin,
              path,
              prompt,
              local: line.id,
              source: line.source,
              entry: line.entry,
              ...agent,
              ...(line.question ? { question: line.question } : {}),
            });
            if (ends) uncertain.add(line.id);
            const answer = yield* link.exchange(request);
            if (answer._tag !== "failed") uncertain.delete(line.id);
            if (answer._tag !== "controlPrepared") return show(answer, request);
            if (
              answer.reference !==
              child(EntryName.make(prompt), keyOf({ issuer: root, local: line.id }))
            )
              return fault;
            return {
              _tag: "dispatch",
              request: { routed: { reference: answer.reference, line: request } },
            } as const;
          }
          if (node?._tag === "input" || node?._tag === "edge" || node?._tag === "disconnect") {
            if (!pin) return offline;
            // These never wait on this computer, so they do not ask the way a launch does.
            const result = yield* link.exchange({
              _tag: "prepare",
              keep: true,
              prompt,
              pin,
              path,
              line,
              ...agent,
            });
            if (result._tag === "pending" || result._tag === "confirmationRequired")
              return { _tag: result._tag };
            if (result._tag === "lineRefused") return show(result);
            if (result._tag === "lineTold")
              return { _tag: "canceled", id: "disconnect:" + line.id, text: result.text } as const;
            const prepared = preparedCall(result, line);
            if (!prepared || !Equal.equals(prepared.checked.room, pin)) return fault;
            return {
              _tag: "dispatch",
              request: { routed: { call: prepared.call, source: line.source } },
            } as const;
          }
          if (node?._tag === "start") return yield* launch({ prompt, path, line }, node.range, pin);
          const names =
            node?._tag === "imports"
              ? node.names.map(({ text }) => [text, picking(prompt, node.room.text, text)] as const)
              : [];
          // An import with no answer leaves its names unknown, also when an earlier one was answered.
          for (const [, key] of names) known.delete(key);
          if (!pin) return { _tag: "pending" } as const;
          const result = yield* ask(link, { prompt, path, line }, pin);
          if (result._tag !== "local")
            return result._tag === "pending" || result._tag === "confirmationRequired"
              ? { _tag: result._tag }
              : fault;
          if (Schema.is(Chosen)(result))
            for (const [name, key] of names) {
              const one = result.selections.find((s) => s.registration.split("/").at(-1) === name);
              if (one) known.set(key, one);
            }
          return { _tag: "local" } as const;
        }).pipe(
          Effect.catchTag("ConnectionFailed", (cause) =>
            Effect.succeed(
              cause.reason !== "temporary"
                ? fault
                : tellsOffline(line)
                  ? offline
                  : ({ _tag: "pending" } as const),
            ),
          ),
          // A launch this computer could not save is not kept, so nothing says that it waits.
          Effect.catchTag("SendFailed", () => Effect.succeed(fault)),
        ),
      admit: (local, request) =>
        Effect.gen(function* () {
          if (Schema.is(Remote)(request)) {
            const item = restore(request);
            if (
              !verify(link) ||
              item.line.local !== local ||
              item.reference !==
                child(EntryName.make(item.line.prompt), keyOf({ issuer: root, local }))
            )
              return fault;
            let answered = false;
            return yield* Effect.gen(function* () {
              answering.add(item.reference);
              yield* remember(item, "control");
              const answer = yield* link.exchange({
                _tag: "decideControl",
                reference: item.reference,
                ...agent,
              });
              const reply = show(answer, item.line);
              if (answer._tag !== "controlReply") return reply;
              answered = pausing(item.line);
              if (answered && reply._tag === "accepted")
                settled.set(item.reference, { item, reply });
              yield* remember(item, "finished");
              return reply;
            }).pipe(
              // A look that began before this answer may end after it, so an answered line stays marked.
              Effect.ensuring(
                Effect.sync(() => {
                  if (!answered) answering.delete(item.reference);
                }),
              ),
            );
          }
          const { call, source, waited } = yield* Schema.decodeUnknownEffect(
            Schema.Struct({
              call: Call,
              source: Schema.String,
              waited: Schema.optionalKey(EntryId),
            }),
            strict,
          )(request);
          if (!verify(link) || !own(call) || !call.checked || call.send.local !== local)
            return fault;
          if (waited) {
            const left = yield* Effect.result(leave(waited, call, source));
            if (left._tag === "Failure") {
              const item = (yield* waits.list).find((one) => one.reference === waited);
              if (left.failure.reason !== "conflict" || !item?.ending) return yield* left.failure;
              return waits.reply(item, { start: 0, end: source.length });
            }
          } else {
            yield* (yield* writer).put("outgoing", { call, source });
            starts.left(call, source, yield* Clock.currentTimeMillis);
          }
          const old = yield* get(call.send);
          const answer = old.decision
            ? state(call, old.decision)
            : yield* submit(link, call, source);
          if (answer._tag === "waiting") return { _tag: "pending" } as const;
          if (answer._tag === "decided" && answer.decision._tag === "accepted")
            return answer.decision;
          return fault;
        }).pipe(
          Effect.catch((cause) =>
            Effect.succeed(
              cause._tag === "ConnectionFailed" && cause.reason === "temporary"
                ? ({ _tag: "pending" } as const)
                : fault,
            ),
          ),
        ),
    };
  };
  const result = Effect.fnUntraced(function* (link: Link, local: Program.DeliveryId) {
    yield* authenticate;
    if (!verify(link)) return yield* failure("denied");
    const send = { issuer: root, local };
    const item = yield* get(send);
    if (!Owner.guards.project(item.call.owner)) return yield* failure("denied");
    const answer = yield* link
      .exchange({ _tag: "readResult", send, ...agent })
      .pipe(Effect.mapError((connection) => new SendFailed({ reason: "unavailable", connection })));
    if (answer._tag !== "sendResult")
      return yield* failure(answer._tag === "failed" ? answer.reason : "invalid");
    return answer.result;
  });
  return { result, send, status, mount, sync, serve, remote, stop, door, requests };
}
