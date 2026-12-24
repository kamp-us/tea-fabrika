import { type RemoteLedger, Revision } from "@kalfa/ledger";
import { Effect, Equal, Exit, Option, Result, Schema, Stream } from "effect";

import { ProgramUnavailable } from "../JournalLedger.ts";
import type { Any } from "../Program.ts";
import { argumentsOf } from "./arguments.ts";
import { canBeHeld, keepOnExhaustion, type Registrations, type Starting } from "./facts.ts";
import { runtimeOf, startsFrom } from "./given.ts";
import { appendFact, readFacts, factsIn, unavailable } from "./ledgerFacts.ts";
import { remaining, settlements } from "./ledgerLocalRestart.ts";
import { runnableOf } from "./parts.ts";
import { buildOf, notStarted, type Saved, type Installation } from "./registry.ts";
import { type Id, Name, type Place } from "./schemas.ts";
import { Writer } from "./self.ts";
import { PROCESSES } from "./streams.ts";
import { waitsOf } from "./supervise.ts";

const invalid = (reason: string) => Effect.die(new Error(reason));

type History = Effect.Success<ReturnType<typeof registrationsOn>>[number];

const requestOf = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);

interface Closing {
  readonly start: Starting;
  readonly pending: boolean;
  readonly children: Closing[];
  readonly operation?: "stop" | "kill" | undefined;
}

/** Read every registration, including starts still waiting for their first ready fact. */
export const registrationsOn = Effect.fnUntraced(function* (ledger: RemoteLedger["Service"]) {
  const streams = yield* unavailable(Stream.runCollect(ledger.streams(PROCESSES)));
  const histories = yield* Effect.forEach(streams, (stream) =>
    Effect.gen(function* () {
      const name = yield* Schema.decodeUnknownEffect(Name)(stream.slice(PROCESSES.length)).pipe(
        Effect.orDie,
      );
      const entries = yield* unavailable(Stream.runCollect(ledger.read(stream, Revision.make(0))));
      const read = factsIn(entries, name, stream);
      if (Result.isFailure(read)) return yield* invalid(read.failure);
      return read.success;
    }),
  );
  return histories.sort((a, b) => a.claimed - b.claimed);
});

/**
 * The starts that the registry of this place and root does not own. It leaves them alone: it never runs or ends them, and never
 * reports them. Another registry on the same ledger started them, in another place, or here with no parent at all while this one
 * has a root. Every child of such a start belongs with it.
 */
export const foreignStarts = (
  histories: Effect.Success<ReturnType<typeof registrationsOn>>,
  owner: { readonly place: Place; readonly root?: Id | undefined },
): ReadonlySet<Id> => {
  const foreign = new Set<Id>();
  // A parent starts before its children, and a child can outlive it. So ended starts count too, oldest first.
  const starts = histories.flatMap((history) => history.starts);
  for (const { start } of starts.toSorted((a, b) => a.position - b.position)) {
    const parent = start.parent?.id;
    if (
      start.place !== owner.place ||
      (parent === undefined ? owner.root !== undefined : foreign.has(parent))
    )
      foreign.add(start.id);
  }
  return foreign;
};

/** Only the sole owner can finish interrupted releases or resume these exact registrations. */
export const recoverable = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  registrations: Registrations,
  place: Place,
  programs: ReadonlyArray<Any>,
  versions: ReadonlyMap<Any, string> | undefined,
  root: Id | undefined,
  holdOnExhaustion?: (name: Name) => boolean,
  installation?: Installation,
  endedBy?: import("./ledgerRegistration.ts").InstallationGuard["endedBy"],
  guarded = false,
) {
  const catalog = new Map<string, Any>();
  const key = (name: string, version?: string) => JSON.stringify([name, version]);
  const installed = new Map<object, string | undefined>();
  for (const program of programs) {
    const { parts } = runnableOf(program);
    const identity = key(parts.name, versions?.get(program));
    if (!installation && catalog.has(identity)) return yield* invalid("ambiguous program");
    catalog.set(identity, program);
    installed.set(program, versions?.get(program));
  }
  const runtime = runtimeOf(yield* Effect.context());
  /** What the registry needs to run one saved job again: nothing while its code is not installed. */
  const jobOf = Effect.fnUntraced(function* (
    history: History,
    start: Starting,
    held: boolean,
  ): Effect.fn.Return<Saved | undefined, ProgramUnavailable> {
    const { life, first, facts, approved, selections } = history;
    if (first !== undefined) {
      const journal = yield* unavailable(
        Stream.runHead(ledger.read("journal/" + start.journal, Revision.make(0))),
      );
      if (Option.isNone(journal) || journal.value.type !== "opened")
        return yield* invalid("missing journal");
    }
    if (installation?.waiting.has(start.id)) return undefined;
    const program = installation
      ? installation.resolve(start)
      : catalog.get(key(start.program, start.version));
    if (
      program === undefined ||
      !installed.has(program) ||
      installed.get(program) !== start.version
    )
      return yield* invalid("missing program or version");
    const args = yield* argumentsOf(start, program).pipe(
      Effect.updateContext(startsFrom(installation, runtime, program)),
    );
    const selected = [...selections.values()].some(({ fact }) => fact.id === start.id);
    const local = start.role === "root" && start.version && waitsOf(runnableOf(program).policy);
    if (start.waits && !local) return yield* invalid("missing local restart policy");
    const writer = Effect.provideService(Writer, buildOf(program, installed, installation));
    const allowance = local ? yield* remaining(ledger, start, history).pipe(writer) : undefined;
    // A crash between a flow's death and its policy's answer leaves nobody to give one.
    // For a job that is never held that answer is its end, so it waits for a stop as before.
    if (held && start.role === "flow" && canBeHeld(start) && life.fate._tag === "down")
      yield* appendFact(ledger, start.process, { _tag: "ended", pid: life.fate.last }).pipe(writer);
    const { approval, started } = life;
    let next: Saved["next"];
    if (approval && started) {
      const died = facts.findLast((fact) => fact._tag === "exited" && fact.pid === started.pid);
      if (died?._tag !== "exited" || died.reason._tag !== "defect")
        return yield* invalid("missing death before an approved life");
      next = { pid: approval.next, last: started.pid, reason: died.reason };
    }
    const spent =
      next !== undefined ||
      (approved !== undefined && !(yield* settlements(ledger, start)).some((p) => p > approved));
    return {
      start,
      program,
      owner: requestOf(start.request)[0],
      args,
      first,
      held,
      selected,
      ...(allowance ? { remaining: allowance } : {}),
      ...(next ? { next } : {}),
      ...(spent ? { spent } : {}),
    };
  });
  const histories = yield* registrationsOn(ledger);
  const foreign = foreignStarts(histories, { place, root });
  const saved: Saved[] = [];
  const owners = new Set<Id>();
  // A child can outlive its parent, so an ended start still tells where its children belong.
  const issuers = new Map(
    histories.flatMap(({ starts }) => starts.map(({ start }) => [start.id, start] as const)),
  );
  const release: Closing[] = [];
  const closing = new Map<string, Closing>();
  for (const history of histories) {
    const { holder: start, life, answers, first, exhausted } = history;
    if (start === undefined) {
      if (life.started !== undefined) return yield* invalid("missing registration");
      continue;
    }
    if (owners.has(start.id)) return yield* invalid("invalid registration");
    const [owner] = requestOf(start.request);
    const parent = start.parent;
    if (parent?.id !== undefined && owner === parent.id) {
      const issuer = issuers.get(parent.id);
      // A registry starts every child in its own place.
      if (
        issuer !== undefined &&
        (issuer.process !== parent.process || issuer.place !== start.place)
      )
        return yield* invalid("invalid parent");
    } else if (
      !foreign.has(start.id) &&
      root !== undefined &&
      (parent?.id !== root || parent.process !== "root" || !start.room)
    ) {
      return yield* invalid("invalid root");
    }
    owners.add(start.id);
    if (foreign.has(start.id)) continue;
    const pending = first === undefined && !answers.has(start.request);
    const held =
      (life.fate._tag === "down" && life.local?._tag !== "restart") ||
      // A saved approval gives it another life. Ended while a restart of its plan was still due, its restarts did not run out: someone ended it.
      (keepOnExhaustion(start, holdOnExhaustion) &&
        exhausted &&
        !life.approval &&
        life.local?._tag !== "restart");
    const flow = closing.get(owner);
    const operation = life.stopping && endedBy ? endedBy(life.stopping, start) : undefined;
    if (life.stopping && endedBy && !operation) return yield* invalid("invalid stopping operation");
    if (operation || life.closing || flow || (!pending && !held && life.fate._tag === "gone")) {
      const stop: Closing = { start, pending, operation, children: [] };
      (flow?.children ?? release).push(stop);
      // What a process started can outlive it. But a guard judges a process by the owners above it, so under one nothing works on once an
      // owner is gone. This registry ended that owner for good and may have stopped before it ended the rest.
      if (operation || guarded || start.role === "flow") closing.set(start.id, stop);
      continue;
    }
    const job = yield* jobOf(history, start, held);
    if (job) saved.push(job);
  }
  // Mirror a live stop. A flow closes before its children and waits for each subtree
  // in reverse sibling order. A durable close before readiness ends that request too.
  const storage = (error: unknown) =>
    error instanceof ProgramUnavailable ? Effect.fail(error) : Effect.die(error);
  const finish = ({
    start,
    pending,
    children,
    operation,
  }: Closing): Effect.Effect<void, ProgramUnavailable> =>
    Effect.gen(function* () {
      if (operation) {
        // A crash may have committed closing before the pid's final fact.
        const { entries } = yield* readFacts(ledger, start.process);
        const read = Result.getOrThrow(
          factsIn(
            entries.filter((e) => e.type !== "closing"),
            start.process,
            "processes/" + start.process,
          ),
        );
        const { fate } = read.life;
        if (fate._tag === "live")
          yield* appendFact(ledger, start.process, {
            _tag: "exited",
            pid: fate.pid,
            reason: { _tag: operation === "kill" ? "killed" : "shutdown" },
          });
        else if (fate._tag === "down" || fate._tag === "owed")
          yield* appendFact(ledger, start.process, { _tag: "ended", pid: fate.last });
      }
      yield* registrations.close(start).pipe(Effect.catch(storage));
      for (const child of children.toReversed()) yield* finish(child);
      yield* registrations
        .finish(
          start,
          pending ? { _tag: "not_started", reason: notStarted(Exit.interrupt()) } : undefined,
        )
        .pipe(Effect.catch(storage));
    }).pipe(
      Effect.provideService(
        Writer,
        buildOf(
          installation
            ? installation.resolve(start)
            : catalog.get(key(start.program, start.version)),
          installed,
          installation,
        ),
      ),
    );
  for (const stop of release.toReversed()) yield* finish(stop);
  // A missing build left this subtree with no local fibers. Use the same
  // checked close as on reopen, without touching any other running tree.
  const finishTree = Effect.fnUntraced(function* (
    top: (start: Starting) => boolean,
    receipt: string | undefined,
    action: "stop" | "kill",
  ) {
    const tree = new Map<Id, Closing>();
    for (const { holder, life, first, answers } of yield* registrationsOn(ledger)) {
      if (!holder || life.stopping !== receipt) continue;
      const parent = holder.parent?.id && tree.get(holder.parent.id);
      if (!parent && !top(holder)) continue;
      if (!installation?.waiting.has(holder.id)) return yield* invalid("changed waiting tree");
      const member: Closing = {
        start: holder,
        pending: first === undefined && !answers.has(holder.request),
        operation: parent ? "stop" : action,
        children: [],
      };
      if (parent) parent.children.push(member);
      tree.set(holder.id, member);
    }
    const [root] = tree.values();
    if (root) yield* finish(root);
    return root !== undefined;
  });
  const finishMissing = (start: Starting, receipt: string, action: "stop" | "kill") =>
    Effect.asVoid(finishTree((one) => Equal.equals(start, one), receipt, action));
  /** The same for whoever started it, under the request it was started with, where no saved stop asks for it. */
  const endMissing = (
    target: { readonly name: Name; readonly id: Id },
    request: string,
    action: "stop" | "kill",
  ) =>
    installation?.waiting.has(target.id)
      ? finishTree(
          (one) => one.id === target.id && one.process === target.name && one.request === request,
          undefined,
          action,
        )
      : Effect.succeed(false);
  // A native owner may be installed while one child is still waiting for code.
  // Walk the committed children together so an absent entry keeps its place.
  const joinChildren = Effect.fnUntraced(function* (
    owner: Starting,
    join: (child: Starting) => Effect.Effect<void>,
  ) {
    const all = yield* registrationsOn(ledger);
    const receipt = all.find(({ holder }) => holder?.id === owner.id)?.life.stopping;
    if (!receipt) return yield* invalid("missing stopping owner");
    for (const { holder, life } of all.toReversed()) {
      if (holder?.parent?.id !== owner.id) continue;
      if (life.stopping !== receipt) return yield* invalid("changed stopping child");
      if (installation?.waiting.has(holder.id)) yield* finishMissing(holder, receipt, "stop");
      else yield* join(holder);
    }
  });
  /** One held job again, once a saved approval names its next life. */
  const approvedJob = Effect.fnUntraced(function* (start: Starting) {
    const history = yield* readFacts(ledger, start.process);
    const { holder, life } = history;
    if (holder?.id !== start.id || !life.approval || life.stopping || life.closing)
      return undefined;
    return yield* jobOf(history, holder, false);
  });
  return { saved, installed, finishMissing, endMissing, joinChildren, approvedJob };
});
