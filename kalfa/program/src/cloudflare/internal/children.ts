import { EntryId, type RemoteLedger, Revision } from "@kalfa/ledger";
import type { ParkedWaits } from "@kalfa/ledger/cloudflare";
import { Duration, Effect, Equal, Exit, Option, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { Answered, Starting } from "../../internal/facts.ts";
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

const Stop = Schema.TaggedUnion({
  refused: { target: Target },
  owned: {
    target: Target,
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
const streamOf = (request: string) => "children/" + scopedId("child", request, key);
export const stopsOf = (id: Id) => "shutdown/" + id;
const invalid = () => Effect.die(new Error("invalid child operation"));
const read = Effect.fnUntraced(function* (ledger: Ledger, stream: string) {
  const entry = yield* unavailable(Stream.runHead(ledger.read(stream, Revision.make(0))));
  if (Option.isNone(entry)) return;
  const receipt = decode(entry.value.body);
  if (entry.value.type !== "child" || entry.value.id !== key) return yield* invalid();
  return receipt;
});
const save = (ledger: Ledger, stream: string, body: Receipt) =>
  unavailable(
    ledger.append(stream, key, { type: "child", body: Schema.encodeSync(Receipt)(body) }),
  );

// The first request to reach the child owns shutdown. Later requests wait for the same release.
export const shutdown = Effect.fnUntraced(function* (ledger: Ledger, start: Starting) {
  const stop = yield* read(ledger, stopsOf(start.id));
  if (!stop) return;
  if (
    stop._tag !== "owned" ||
    stop.id !== start.id ||
    stop.parent !== start.parent?.id ||
    stop.name !== start.process ||
    stop.shutdown !== start.shutdown ||
    !Equal.equals(stop, yield* read(ledger, streamOf(stop.request)))
  )
    return yield* invalid();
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
      return yield* dispatch(ledger, runners, claim, conflicts);
    }).pipe(Effect.orDie);
  const terminateChild: Process["Service"]["terminateChild"] = (target, options) =>
    Effect.gen(function* () {
      const request = requireCaller(options);
      if (!request) return yield* invalid();
      const stream = streamOf(request);
      const prior = yield* read(ledger, stream);
      if (prior && (!("target" in prior) || !Equal.equals(prior.target, target)))
        return yield* invalid();
      const name = typeof target === "string" ? target : target.name;
      const saved = yield* readFacts(ledger, name);
      const child = saved.holder;
      const stop =
        prior ??
        (child?.parent?.id === parent.id &&
        child.parent.process === parent.process &&
        saved.first !== undefined &&
        (typeof target === "string" || target.id === child.id)
          ? Stop.cases.owned.make({
              target,
              name,
              id: child.id,
              parent: parent.id,
              pid: parent.pid,
              shutdown: child.shutdown,
              request,
            })
          : Stop.cases.refused.make({ target }));
      if (!prior) yield* save(ledger, stream, stop);
      if (stop._tag === "refused") return yield* new NotChild({ process: name });
      if (stop.name !== name || stop.parent !== parent.id || stop.request !== request)
        return yield* invalid();
      if (saved.entries.some((e) => e.id === "released:" + stop.id)) return;
      if (!child || child.id !== stop.id || child.parent?.id !== parent.id) return yield* invalid();
      if (!(yield* shutdown(ledger, child))) yield* save(ledger, stopsOf(stop.id), stop);
      const waited = yield* unavailable(parked.wait(parent.id, processesOf(name), saved.head));
      if (waited._tag === "Ready") {
        const latest = yield* readFacts(ledger, name);
        if (latest.entries.some((e) => e.id === "released:" + stop.id)) return;
      }
      return yield* Effect.die(awaitingRelease);
    }).pipe(Effect.catchTag("ProgramUnavailable", Effect.die));
  return { startChild, terminateChild };
};
