import { EntryId, type RemoteLedger, Revision } from "@kalfa/ledger";
import type { ParkedWaits } from "@kalfa/ledger/cloudflare";
import { Duration, Effect, Equal, Exit, Option, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { Answered, Registration, Starting } from "../../internal/facts.ts";
import { processesOf, readFacts, unavailable } from "../../internal/ledgerFacts.ts";
import { scopedId } from "../../internal/ledgerInbox.ts";
import { snapshot } from "../../internal/parts.ts";
import { type CallOptions, notStarted } from "../../internal/registry.ts";
import { Id, Name, NotChild, Pid, Target } from "../../internal/schemas.ts";
import { withoutStep } from "../../internal/step.ts";
import type { Process } from "../../Process.ts";
import { dispatch, type Installation } from "./registered.ts";
import { installedProgram } from "./supervision.ts";

type Ledger = RemoteLedger["Service"];
interface Parent {
  readonly process: Name;
  readonly id: Id;
  readonly pid: Pid;
}

const control = {
  target: Target,
  signal: Schema.optionalKey(Schema.Literal("kill")),
  startRequest: Schema.optionalKey(Schema.String),
};
const Stop = Schema.TaggedUnion({
  refused: control,
  owned: {
    ...control,
    name: Name,
    id: Id,
    parent: Id,
    pid: Pid,
    shutdown: Schema.Finite,
    request: Schema.String,
  },
});
const Receipt = Schema.Union([Starting, Answered, Stop]);
type Receipt = typeof Receipt.Type;
const decode = Schema.decodeUnknownSync(Receipt, { onExcessProperty: "error" });
const key = EntryId.make("operation");
const kill = EntryId.make("kill");
const streamOf = (request: string) => "children/" + scopedId("child", request, key);
export const stopsOf = (id: Id) => "shutdown/" + id;
const invalid = () => Effect.die(new Error("invalid child operation"));
const read = Effect.fnUntraced(function* (ledger: Ledger, stream: string) {
  const entry = yield* unavailable(Stream.runLast(ledger.read(stream, Revision.make(0))));
  if (Option.isNone(entry)) return;
  const receipt = decode(entry.value.body);
  const expected =
    receipt._tag === "owned" && receipt.signal && stream === stopsOf(receipt.id) ? kill : key;
  if (entry.value.type !== "child" || entry.value.id !== expected) return yield* invalid();
  return receipt;
});
const save = (ledger: Ledger, stream: string, body: Receipt, entry = key) =>
  unavailable(
    ledger.append(stream, entry, { type: "child", body: Schema.encodeSync(Receipt)(body) }),
  );

// A kill can overtake a pending shutdown. Both wait for the same release.
export const shutdown = Effect.fnUntraced(function* (
  ledger: Ledger,
  start: Starting,
  operation?: string,
) {
  const stream = stopsOf(start.id);
  const queued = yield* read(ledger, stream);
  if (queued && queued._tag !== "owned") return yield* invalid();
  const request = queued?.signal ? queued.request : (operation ?? queued?.request);
  if (request === undefined) return;
  const stop = yield* read(ledger, streamOf(request));
  if (
    stop?._tag !== "owned" ||
    stop.request !== request ||
    stop.id !== start.id ||
    stop.parent !== start.parent?.id ||
    stop.name !== start.process ||
    stop.shutdown !== start.shutdown ||
    (stop.startRequest !== undefined && stop.startRequest !== start.request)
  )
    return yield* invalid();
  // A lost reply to the process append can leave the wake stream empty.
  if (!queued || (stop.signal && !queued.signal))
    yield* save(ledger, stream, stop, stop.signal ? kill : key);
  else if (!Equal.equals(stop, queued)) return yield* invalid();
  return stop;
});
export const awaitingRelease = Symbol("awaiting child release");

export const childrenOn = (
  ledger: Ledger,
  parked: ParkedWaits["Service"],
  installed: Installation,
  start: Starting,
  parent: Parent,
  conflicts: number,
) => {
  const requireCaller = (options: CallOptions) => {
    if (options.caller?.pid !== parent.pid || options.caller.name !== parent.process)
      return undefined;
    return JSON.stringify([parent.id, options.id]);
  };
  const startChild: Process["Service"]["startChild"] = (child, options) =>
    Effect.gen(function* () {
      const request = requireCaller(options);
      const { runners } = installed;
      const program = installed.selections.get(child.program);
      const selected = installedProgram(child.program);
      const room = child.room ?? start.room;
      if (!request || !runners || !program || !selected || !room || !Schema.is(Name)(child.name))
        return yield* invalid();
      const version = installed.versions.get(program);
      if (!version || (child.version !== undefined && child.version !== version))
        return yield* invalid();
      const stream = streamOf(request);
      const prior = yield* read(ledger, stream);
      if (prior && prior._tag !== "starting" && prior._tag !== "answered") return yield* invalid();
      if (!prior && options.beforeClaim) yield* options.beforeClaim;
      const id = prior?.id ?? Id.make(SecureRandom.uuidV4Unsafe());
      const process = child.name;
      const args = yield* Effect.exit(
        snapshot(selected.parts, child).pipe(Effect.updateContext(withoutStep)),
      );
      const proposal: Starting | Answered = Exit.isFailure(args)
        ? {
            _tag: "answered",
            process,
            id,
            request,
            answer: { _tag: "not_started", reason: notStarted(args) },
          }
        : {
            _tag: "starting",
            process,
            id,
            request,
            parent,
            version,
            program,
            room,
            place: start.place,
            journal: process + "#" + id,
            shutdown: Duration.toMillis(Duration.fromInputUnsafe(child.shutdown ?? "5 seconds")),
            ...(child.role === undefined ? {} : { role: child.role }),
            ...(selected.restart ? { restart: selected.restart } : {}),
            ...args.value.fields,
          };
      if (!prior) yield* save(ledger, stream, proposal);
      else if (
        !Equal.equals(
          proposal,
          prior._tag === "starting"
            ? { ...prior, parent: { ...prior.parent, pid: parent.pid } }
            : prior,
        )
      )
        return yield* invalid();
      // A claim already in the Ledger retains the issuer's historical pid.
      const { holder } = yield* readFacts(ledger, process);
      const claim =
        holder?.request === request && proposal._tag === "starting" && holder.parent
          ? { ...proposal, parent: { ...parent, pid: holder.parent.pid } }
          : proposal;
      return yield* dispatch(ledger, runners, claim, conflicts, {
        retryOnPending: options.retryOnPending,
      });
    }).pipe(Effect.orDie);
  const terminateChild: Process["Service"]["terminateChild"] = (target, options) =>
    Effect.gen(function* () {
      const request = requireCaller(options);
      if (!request) return yield* invalid();
      const stream = streamOf(request);
      const prior = yield* read(ledger, stream);
      const startRequest =
        options.startRequest === undefined
          ? undefined
          : JSON.stringify([parent.id, options.startRequest]);
      const call = {
        target,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(startRequest === undefined ? {} : { startRequest }),
      };
      if (
        prior &&
        (!("target" in prior) ||
          !Equal.equals(prior.target, target) ||
          prior.signal !== options.signal ||
          prior.startRequest !== startRequest)
      )
        return yield* invalid();
      const name = typeof target === "string" ? target : target.name;
      const exact =
        prior?._tag === "owned" ? prior.id : typeof target === "string" ? undefined : target.id;
      const saved = yield* readFacts(ledger, name, processesOf(name), exact);
      const child = saved.holder;
      const released = saved.released;
      const answer = startRequest === undefined ? undefined : saved.answers.get(startRequest);
      const bound =
        released &&
        released.request === startRequest &&
        answer?._tag === "started" &&
        answer.id === released.id
          ? released
          : saved.first !== undefined
            ? child
            : undefined;
      const stop =
        prior ??
        (bound?.parent?.id === parent.id &&
        bound.parent.process === parent.process &&
        bound.place === start.place &&
        (startRequest === undefined || bound.request === startRequest) &&
        (typeof target === "string" || target.id === bound.id)
          ? Stop.cases.owned.make({
              ...call,
              name,
              id: bound.id,
              parent: parent.id,
              pid: parent.pid,
              shutdown: bound.shutdown,
              request,
            })
          : Stop.cases.refused.make(call));
      if (!prior) yield* save(ledger, stream, stop);
      if (stop._tag === "refused") return yield* new NotChild({ process: name });
      if (stop.name !== name || stop.parent !== parent.id || stop.request !== request)
        return yield* invalid();
      if (released?.id === stop.id) return;
      if (!child || child.id !== stop.id || child.parent?.id !== parent.id) return yield* invalid();
      const pending = yield* shutdown(ledger, child, saved.life.stopping);
      let after = saved.head;
      if (!pending || (stop.signal && !pending.signal)) {
        // Publish and stop contend on the same revision. The separate wake stream
        // can be rebuilt from this fact and the parent's saved operation.
        const body = Schema.encodeSync(Registration)({
          _tag: "stopping",
          process: name,
          id: stop.id,
          operation: request,
        });
        const placed = yield* unavailable(
          ledger.append(
            processesOf(name),
            EntryId.make((stop.signal ? "kill:" : "stopping:") + stop.id),
            { type: "stopping", body },
          ),
        );
        // Skip only our own append. A release may have landed between the read and the stop.
        if (placed.revision === after + 1) after = placed.revision;
        yield* save(ledger, stopsOf(stop.id), stop, stop.signal ? kill : key);
      }
      const waited = yield* unavailable(parked.wait(parent.id, processesOf(name), after));
      if (waited._tag === "Ready") {
        const latest = yield* readFacts(ledger, name, processesOf(name), stop.id);
        if (latest.released) return;
      }
      return yield* Effect.die(awaitingRelease);
    }).pipe(Effect.catchTag("ProgramUnavailable", Effect.die));
  return { startChild, terminateChild };
};
