import { type OperationUse, tooRare } from "@kalfa/fabsh";
import { EntryId, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Clock, Context, Duration, Effect, Option, Result, Schema } from "effect";

import {
  BindingExpired,
  BindingLost,
  BindingRecheck,
  BindingRefused,
  BindingWait,
  CALLS,
  childName,
  type Declarations,
  freshEnough,
  ownerOf,
  resolve,
  savedAge,
  type Shape,
} from "./Bindings.ts";
import { type guardFor, wake } from "./Execution.ts";
import { jobDeadline, launchOf, nextCheck, rootOf } from "./ScriptRunner.ts";
import { digest, standingOf } from "./Send.ts";
import { rows } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";
import { readChoice } from "./Versions.ts";

const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
type Need = Program.Declaration["needs"][number];
type Starting = ProcessLedger.Starting;
type Reason = typeof BindingExpired | typeof BindingLost | typeof BindingRefused;
type Acting = NonNullable<Effect.Success<typeof ProcessLedger.acting>>;

/** What a host gives the calls of its scripts' steps. */
interface CallHost {
  /** The runner's ledger: only the runner writes what is saved here. */
  readonly ledger: Pick<Ledger["Service"], "transaction" | "wait">;
  readonly guard: Pick<ReturnType<typeof guardFor>, "held" | "allowed">;
  /** The client for one running provider, or none while this host does not serve it. */
  readonly supply: (
    to: To,
    contract: Program.Operation,
  ) => Program.Provider<Program.Operation> | undefined;
  /** The uses and steps of an installed script, by the start of its runner. */
  readonly shapeOf: (start: Starting) => Shape | undefined;
  readonly declarations: Declarations;
  /** What the installed programs need. Two programs share a service only by the contract object they both wrote, not a declaration's copy. */
  readonly needs: Iterable<Need>;
  /** The host's own services, for a role nobody chose. */
  readonly services: Context.Context<never>;
  /** End the script this step belongs to, for this reason, or only wait for the end it already has. */
  readonly end: (reason?: Reason) => Effect.Effect<never>;
}

/** What is saved about one call, oldest first. Its last row says where it stands, and its first `sent` who gets it. */
const Row = Schema.TaggedUnion({
  /** Nobody can take it yet. `opening`: its provider lives, this host has not opened it, and the deadline is this wait's own. */
  waiting: { deadline: Schema.Int, opening: Schema.optionalKey(Schema.Literal(true)) },
  /** It may leave, for this one process and no other. */
  sent: {
    to: To,
    job: Schema.Struct({ name: Process.Name, id: Process.Id }),
    delivery: Schema.String,
    call: Schema.String,
    operation: Schema.String,
    version: Schema.String,
    input: Schema.Json,
    sender: Schema.Json,
  },
});
type Row = typeof Row.Type;
const readRow = Schema.decodeUnknownSync(Row);
const writeRow = Schema.encodeSync(Schema.toCodecJson(Row));
/** The rows of one call, and how to add one. */
const historyOf = (tx: Transaction, stream: string) => {
  const all = Result.getOrThrow(rows(tx, stream)).map((row) => readRow(row.body));
  const last = all.at(-1);
  return {
    sent: all.find((row) => Row.guards.sent(row)),
    open: last && Row.guards.waiting(last) ? last : undefined,
    save: (row: Row) => {
      const id = EntryId.make(String(tx.head(stream).revision + 1));
      Result.getOrThrow(tx.append(stream, id, { type: row._tag, body: writeRow(row) }));
    },
  };
};

const startOf = (tx: Transaction, name: string, id: Starting["id"]) => {
  const read = ProcessLedger.registration(tx, Process.Name.make(name), id);
  const holder = Result.isSuccess(read) ? read.success.holder : undefined;
  return holder?.id === id ? holder : undefined;
};
/** Whether a runner above this step is gone, or saved its end and not yet its exit. */
const over = (tx: Transaction, start: Starting) => {
  for (let at = start; at.parent?.id !== undefined && at.parent.process !== "root";) {
    const above = startOf(tx, at.parent.process, at.parent.id);
    if (!above || ProcessLedger.finishing(tx, above.journal)) return true;
    at = above;
  }
  return false;
};
/**
 * The use behind a step's need and the provider chosen for it. `own`: no script started this process, or the script that did names nobody for
 * this role. `over`: its runner is gone. `unread`: this host cannot read the script's choice, and must not make one itself.
 */
const chosenFor = (tx: Transaction, host: CallHost, { parent, process }: Starting, key: string) => {
  if (!parent?.id || parent.process === "root") return "own";
  const runner = startOf(tx, parent.process, parent.id);
  if (!runner) return "over";
  const launch = Option.getOrUndefined(launchOf(runner.args));
  const shape = host.shapeOf(runner);
  // A script is one by its program or by how it was started, never by the names of its arguments, which any program may use. A room's own
  // process has the same role and no arguments.
  const script =
    shape || readChoice(runner) || (runner.role === "flow" && runner.args !== undefined);
  if (!script) return "own";
  if (!launch || !shape) return "unread";
  const slot = shape.steps.findIndex((_, i) => childName(runner.id, i) === process);
  const use = shape.uses.find(
    (use): use is OperationUse =>
      use.path.length === 1 &&
      use.path[0]!.slot === slot &&
      "need" in use &&
      use.need.service.key === key,
  );
  if (!use) return "unread";
  const { choice, role } = use;
  if (choice._tag === "outstanding") {
    const entry = launch.borrowed.find((one) => one.role === role);
    return entry ? { use, entry } : "own";
  }
  const at = shape.steps.findIndex((step) => step.alias === choice.step);
  const version = shape.steps[at]?.version;
  if (version === undefined) return { use, entry: undefined };
  const name = childName(runner.id, at);
  return {
    use,
    entry: { _tag: "sibling", role, name, version: ProgramVersion.make(version) } as const,
  };
};

/** Why a process that checks this often at most is too slow for a step, or none. An age that was given and cannot be read is never met. */
const tooSlow = (
  host: CallHost,
  { program, version, args }: Starting,
  use: OperationUse,
  shortest: Duration.Duration | undefined,
) => {
  const declaration = version === undefined ? undefined : host.declarations(program, version);
  const age = savedAge(use.need.contract, declaration, args);
  if (Result.isFailure(age)) return tooRare(use, undefined);
  return age.success === undefined || freshEnough(age.success, shortest)
    ? undefined
    : tooRare(use, age.success, shortest);
};

/** One request of a running body, and where it is kept. */
interface Request {
  readonly acting: Acting;
  readonly service: string;
  readonly contract: Program.Operation;
  readonly stream: string;
  readonly call: string;
  readonly input: Schema.Json;
}
type Look =
  /** No script chose a provider here: the host's own service answers. */
  | { readonly _tag: "own" }
  | {
      readonly _tag: "sent";
      readonly to: To;
      readonly provider: Program.Provider<Program.Operation>;
    }
  /** `slow`: a process is there, and why it cannot answer as often as the step asks. */
  | { readonly _tag: "waiting"; readonly deadline: number; readonly slow?: string }
  | { readonly _tag: "held"; readonly wake: Effect.Effect<void> }
  /** This sender may not, and nothing was saved: only this input is dropped. */
  | { readonly _tag: "denied" }
  | { readonly _tag: "over" }
  | { readonly _tag: "ends"; readonly reason: Reason; readonly slow?: string };

/**
 * One look for one request, in one transaction: whether the job may go on, who the call is for, whether its sender may reach that one, whether
 * that one checks as often as the step asks, and what is saved about it all. A send is saved here, before the call leaves, so no crash can give it to another process.
 */
function look(tx: Transaction, host: CallHost, request: Request, now: number, wait: number): Look {
  const { job, delivery, init, metadata } = request.acting;
  const start = startOf(tx, job.name, job.id);
  if (!start) return { _tag: "over" };
  const found = chosenFor(tx, host, start, request.service);
  if (found === "own") return { _tag: "own" };
  // The guard reads every owner above this step, so ask it only while they are there.
  if (found === "over" || over(tx, start)) return { _tag: "over" };
  const held = host.guard.held(tx, job);
  if (held === false) return { _tag: "over" };
  if (held !== undefined) return { _tag: "held", wake: wake(host.ledger, held) };
  if (found === "unread") return { _tag: "ends", reason: BindingRefused };
  const history = historyOf(tx, request.stream);
  const { sent, open, save } = history;

  let to: To | undefined;
  let shortest: Duration.Duration | undefined;
  if (sent) {
    // The one that was sent for keeps the call. No replacement gets it.
    const standing = standingOf(
      Result.getOrThrow(ProcessLedger.registration(tx, sent.to.name, sent.to.id)),
      sent.to.id,
    );
    if (standing === "gone") return { _tag: "ends", reason: BindingLost };
    if (standing === "live") to = sent.to;
  } else {
    const { use, entry } = found;
    const resolved = resolve(tx, entry, use, ownerOf(entry), host.declarations);
    if (resolved._tag === "refused") return { _tag: "ends", reason: BindingRefused };
    if (resolved._tag === "ready") ({ to, shortest } = resolved);
  }

  const here = host.guard.allowed(tx, job, metadata);
  const there = here === true && to ? host.guard.allowed(tx, job, metadata, to.room) : here;
  if (typeof there !== "boolean") return { _tag: "held", wake: there.wake };
  if (!there && !init && !sent && !open) return { _tag: "denied" };
  if (open && now >= open.deadline) return { _tag: "ends", reason: BindingExpired };

  // Only now, so a sender without access reads no interval and starts no wait. A call that was sent keeps its process.
  const slow = to && there && !sent ? tooSlow(host, start, found.use, shortest) : undefined;
  const target = there && slow === undefined ? to : undefined;
  if (target) {
    const provider = host.supply(target, request.contract);
    if (provider?.contract === request.contract) {
      const { call, contract, input } = request;
      const { operation, version } = contract;
      const sender = metadata.identity ?? null;
      if (!sent)
        save({ _tag: "sent", to: target, job, delivery, call, operation, version, input, sender });
      else met(history);
      return { _tag: "sent", to: target, provider };
    }
  }
  const deadline = missed(tx, request, history, target !== undefined, now, wait);
  const why = slow === undefined ? {} : { slow };
  return now >= deadline
    ? { _tag: "ends", reason: BindingExpired, ...why }
    : { _tag: "waiting", deadline, ...why };
}

/**
 * Nobody can take this call now. Save its wait, if this is news, and answer the deadline. A provider that lives and is not open here has not
 * left, so that wait has a limit of its own. Everyone else is a miss, and the job has one deadline for all of them.
 */
function missed(
  tx: Transaction,
  { acting: { job } }: Request,
  { open, save }: ReturnType<typeof historyOf>,
  opening: boolean,
  now: number,
  wait: number,
) {
  if (open && (opening || !open.opening)) return open.deadline;
  const own = open?.deadline ?? now + wait;
  const start = startOf(tx, job.name, job.id);
  const root = (start && rootOf(tx, start)?.id) ?? job.id;
  const deadline = opening ? own : Math.min(own, jobDeadline(tx, root, own));
  if (now < deadline) save({ _tag: "waiting", deadline, ...(opening && { opening }) });
  return deadline;
}

/** The call was answered, or can be again: a wait that opened since it left is over. */
function met({ sent, open, save }: ReturnType<typeof historyOf>) {
  if (open && sent) save(sent);
}

/** Read the process a call left for, while the call is in flight. Answers why the job ends, if that process cannot answer any more. */
function watch(
  tx: Transaction,
  host: CallHost,
  request: Request,
  to: To,
  now: number,
  wait: number,
): Reason | undefined {
  const standing = standingOf(
    Result.getOrThrow(ProcessLedger.registration(tx, to.name, to.id)),
    to.id,
  );
  if (standing === "gone") return BindingLost;
  const history = historyOf(tx, request.stream);
  if (standing === "live" && host.supply(to, request.contract)) return void met(history);
  const deadline = missed(tx, request, history, standing === "live", now, wait);
  return now >= deadline ? BindingExpired : undefined;
}

/**
 * The services the steps of scripts need, as the steps call them. A step whose script chose a provider for its role reaches that one: each
 * call looks first, saves who it goes to, and only then leaves. While nobody can take it, the call waits and looks again, to the job's one
 * deadline. Any other caller gets the host's own service.
 */
export function boundCalls(host: CallHost): Context.Context<never> {
  let context = host.services;
  for (const { service, contract } of new Map(
    Array.from(host.needs, (need) => [need.service.key, need]),
  ).values()) {
    const own = Context.getOrUndefined(host.services, service) as
      | Program.Provider<Program.Operation>
      | undefined;
    const direct = (input: unknown) =>
      own ? own.call(input) : Effect.die(new Error("no provider for role " + contract.role));
    const encode = Schema.encodeUnknownEffect(Schema.toCodecJson(contract.input));

    const call = Effect.fn("os.providerCall")(function* (input: unknown) {
      const acting = yield* ProcessLedger.acting;
      if (!acting) return yield* direct(input);
      const { job, delivery, init } = acting;
      const { operation, version } = contract;
      const saved = yield* Effect.orDie(encode(input));
      const asked = { service: service.key, operation, version, input: saved };
      const nth = acting.call(yield* digest(asked));
      const key = yield* digest({ ...asked, job: job.id, delivery, init, call: nth });
      const request: Request = {
        acting,
        service: service.key,
        contract,
        stream: CALLS + job.id + ":" + key,
        call: nth,
        input: saved,
      };
      const clock = yield* Clock.Clock;
      const wait = Duration.toMillis(yield* BindingWait);
      const recheck = yield* BindingRecheck;
      // The clock is read inside, so a call is always saved strictly before its deadline.
      const looks = Effect.orDie(
        host.ledger.transaction((tx) =>
          look(tx, host, request, clock.currentTimeMillisUnsafe(), wait),
        ),
      );
      let regular: number | undefined;
      let told: string | undefined;
      for (;;) {
        const seen = yield* looks;
        if (seen._tag === "own") return yield* direct(input);
        if (seen._tag === "denied") return yield* ProcessLedger.deny;
        // From here on the step may take long. A host that opens must not wait for it.
        yield* ProcessLedger.parked;
        if (seen._tag === "over") return yield* host.end();
        if (seen._tag === "waiting" || seen._tag === "ends") {
          if (seen.slow !== undefined && seen.slow !== told) yield* Effect.logWarning(seen.slow);
          told = seen.slow;
        }
        if (seen._tag === "ends") return yield* host.end(seen.reason);
        if (seen._tag === "held") {
          regular = undefined;
          yield* Effect.raceFirst(seen.wake, Effect.sleep(recheck));
          continue;
        }
        if (seen._tag === "waiting") {
          const now = yield* Clock.currentTimeMillis;
          const next = yield* nextCheck(now, seen.deadline, regular);
          regular = next?.regular;
          yield* Effect.sleep(Math.max(0, (next?.at ?? seen.deadline) - now));
          continue;
        }
        regular = undefined;
        const { to, provider } = seen;
        const watching = Effect.andThen(
          Effect.sleep(recheck),
          Effect.orDie(
            host.ledger.transaction((tx) =>
              watch(tx, host, request, to, clock.currentTimeMillisUnsafe(), wait),
            ),
          ),
        ).pipe(Effect.repeat({ until: (reason) => reason !== undefined }));
        const answer = yield* Effect.raceFirst(
          provider.call(input).pipe(
            Effect.map((value) => ({ value })),
            // The provider went down, or died on the request. That is its fault and not the step's: ask the same one again.
            Effect.catchCause((cause) =>
              Cause.hasDies(cause)
                ? Effect.as(Effect.logWarning("A provider call failed", cause), "again" as const)
                : Effect.failCause(cause),
            ),
          ),
          Effect.map(watching, (reason) => ({ reason: reason! })),
        );
        if (answer === "again") yield* Effect.sleep(recheck);
        else if ("reason" in answer) return yield* host.end(answer.reason);
        else {
          // Only now is the wait over for a step that runs again. A host that stops before this lost the answer too.
          yield* Effect.orDie(host.ledger.transaction((tx) => met(historyOf(tx, request.stream))));
          return answer.value;
        }
      }
    });
    context = Context.add(context, service, { contract, call });
  }
  return context;
}
