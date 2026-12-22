import { cannotAnswer, serves, unserved } from "@kalfa/fabsh";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Equal, Predicate, Result, Schema, Semaphore } from "effect";
import { SecureRandom } from "effect/crypto";

import { type Declarations, KnownPrograms } from "./Bindings.ts";
import { unaccepted } from "./Defaults.ts";
import { reopened } from "./Ending.ts";
import { guardFor } from "./Execution.ts";
import { onlyStarts } from "./ScriptRunner.ts";
import {
  type Choice,
  type Decision,
  fail,
  type Start,
  StartupFailed,
  StartupHost,
} from "./Start.ts";
import { type Definition, File, type Installation, review } from "./StartFile.ts";
import {
  Answers,
  book,
  evidence,
  history,
  registration,
  type Report,
  transaction,
} from "./StartLedger.ts";
import { strict } from "./TreeLedger.ts";
import { installation as installed } from "./Versions.ts";
import { projectWriter } from "./Writers.ts";

type Name = typeof Process.Name.Type;
type Host = StartupHost["Service"];
type Book = ReturnType<typeof book>;
const readOnly = ({ get, head, read }: Transaction) => ({ get, head, read });
const refused = (name: Name, reason: string) => ({ _tag: "refused", name, reason }) as const;
const missing = (name: Name) =>
  refused(
    name,
    "Add a summon line for @" + name + " in /etc/start.fab or supply it with a binding.",
  );
/** The installed program, while the project may still start it with the actions its start asks for. */
function permitted(tx: Transaction, host: Host, program: string) {
  const entry = host.installation.entries.get(program);
  const scope = host.computer.project;
  const view = readOnly(tx);
  return (
    entry &&
    host.grants(view, scope, "root", ["start"]) === true &&
    host.grants(view, scope, program, entry.declaration.startup.actions) === true &&
    entry
  );
}
function granted(tx: Transaction, host: Host, c: Pick<Choice, "program" | "room" | "version">) {
  const entry = permitted(tx, host, c.program);
  return entry && entry.version === c.version && entry.source.room === c.room && entry;
}
type Provider = Program.Provider<Program.Operation>;
type Need = Program.Declaration["needs"][number];
/** Everything a program could find on a provider beside its contract and its call, on its class too. */
function membersOf(value: object) {
  const found = new Set<PropertyKey>();
  for (let at = value; at && at !== Object.prototype; at = Object.getPrototypeOf(at))
    for (const key of Reflect.ownKeys(at))
      if (key !== "contract" && key !== "call" && (key !== "constructor" || at === value))
        found.add(key);
  return found;
}
const memberOf = (provider: Provider, key: PropertyKey): unknown => Reflect.get(provider, key);
const serving = (value: unknown, contract: Program.Operation): value is Provider =>
  Predicate.hasProperty(value, "contract") &&
  value.contract === contract &&
  Predicate.hasProperty(value, "call") &&
  typeof value.call === "function";
/**
 * Why a provider's optional members cannot be passed on, or none when they can: they are the ones the host offers, and the ones the program
 * lists. Any other would be lost to the program without a word.
 */
function misfit(host: Host, { service, contract, optional }: Need, provider: Provider) {
  const offered = new Map<PropertyKey, Program.Operation>(
    Object.entries(host.optional?.get(service.key) ?? {}),
  );
  const listed = new Map<PropertyKey, Program.Operation>(Object.entries(optional ?? {}));
  const told = (key: PropertyKey, how: string) =>
    `The provider for ${JSON.stringify(contract.role)} ${how}: ${JSON.stringify(String(key))}.`;
  for (const key of new Set([...offered.keys(), ...membersOf(provider)])) {
    const member = memberOf(provider, key);
    const wanted = offered.get(key);
    if (member === undefined && !wanted) continue;
    if (member === undefined) return told(key, "is missing a part this project offers");
    if (
      !wanted ||
      listed.get(key) !== wanted ||
      !serving(member, wanted) ||
      membersOf(member).size > 0
    )
      return told(key, "has a part this project does not know");
  }
  return undefined;
}
/** Whether the project may start a program and go on with it, its providers' optional members aside. */
function permits(tx: Transaction, host: Host, c: Choice) {
  const entry = granted(tx, host, c);
  return (
    entry &&
    c.bindings.every((b) => {
      const { holder, life } = registration(tx, b.name);
      return holder?.id === b.id && life.fate._tag === "live";
    }) &&
    entry.declaration.needs.every(({ contract }) => serving(host.supply(c, contract), contract))
  );
}
/** The reason a person reads when a program's provider does not fit, or none. Any other refusal has a reason of its own. */
function unfit(host: Host, c: Choice) {
  for (const need of host.installation.entries.get(c.program)?.declaration.needs ?? []) {
    const provider = host.supply(c, need.contract);
    const reason = provider && misfit(host, need, provider);
    if (reason) return reason;
  }
  return undefined;
}
const allowed = (tx: Transaction, host: Host, c: Choice) =>
  permits(tx, host, c) && unfit(host, c) === undefined;
const denial = (tx: Transaction, host: Host, c: Choice, otherwise = "Startup denied.") =>
  (permits(tx, host, c) && unfit(host, c)) || otherwise;
function status(tx: Transaction, start: Start) {
  const { life, holder } = registration(tx, start.name, start.id);
  if (holder?.id !== start.id || life.closing) return "stopped";
  return life.fate._tag === "live" ? "running" : "waiting";
}
/**
 * Whether this exact process is a start-file process: the start book names its id, it has not ended, and its program still has the grants its
 * start needs. A process that keeps an older version or room than the installed one still counts. Only this function says so. A line that is only reserved names no process, so it counts once its own registration is there.
 */
function started(tx: Transaction, host: Host, { name, id }: Pick<Start, "name" | "id">) {
  const { holder, life } = registration(tx, name);
  // The book keeps the id of an ended process, and so does its name once it ran out of restarts.
  const open =
    life.fate._tag === "down"
      ? life.local?._tag === "restart"
      : life.fate._tag !== "gone" || !life.started;
  if (holder?.id !== id || life.closing || !open) return false;
  const saved = book(tx, host);
  const known = saved.actual.get(name);
  if (known?.id === id) return !!permitted(tx, host, known.program);
  const claim = saved.pending.get(name);
  const proof = claim && evidence(tx, host, claim.choice, claim.position);
  if (!claim || !proof || proof === "refused") return false;
  return (
    (proof === "starting" || proof.start.id === id) && !!permitted(tx, host, claim.choice.program)
  );
}
function gate(
  tx: Transaction,
  host: Host,
  request: EntryId,
  starts: readonly Start[],
  active: File | undefined,
): Decision {
  const current = active && review(active, host.installation).definitions;
  const waiting = [];
  for (const s of starts) {
    const state = status(tx, s);
    if (state === "stopped") return { _tag: "ended", id: s.id };
    if (!current?.has(s.name)) return missing(s.name);
    if (state === "waiting") waiting.push(s.id);
    if (!allowed(tx, host, s))
      return refused(s.name, denial(tx, host, s, "The program no longer has its grants."));
  }
  if (host.authorize(readOnly(tx), request) !== true)
    return refused(starts[0]?.name ?? Process.Name.make("root"), "Launch denied.");
  return waiting.length ? { _tag: "waiting", starts, for: waiting } : { _tag: "ready", starts };
}

function recover(tx: Transaction, host: Host) {
  const first = book(tx, host);
  let changed = false;
  for (const { choice, position } of first.pending.values()) {
    const proof = evidence(tx, host, choice, position);
    if (!proof || proof === "starting") continue;
    first.write(
      proof === "refused"
        ? { _tag: "refused", request: choice.request }
        : { _tag: "confirmed", start: proof.start },
    );
    changed = true;
  }
  return changed ? book(tx, host) : first;
}

// A service key used by two invocations must not confer the other invocation's grants.
function capabilities(host: Host) {
  let context = Context.empty();
  const keys = new Set<string>();
  for (const { declaration } of host.installation.entries.values()) {
    for (const { service } of declaration.needs) {
      if (keys.has(service.key)) continue;
      keys.add(service.key);
      const contract = host.contracts.get(service.key);
      if (!contract) continue;
      // The operation and each optional member go through this one look, at every use.
      const through = (key?: string) =>
        Effect.fnUntraced(function* (input: unknown) {
          const id = yield* ProcessLedger.Recipient;
          const provider = yield* transaction(host.ledger, (tx) => {
            const saved = book(tx, host);
            const choices = [
              ...saved.actual.values(),
              ...Array.from(saved.pending.values(), (p) => p.choice),
            ];
            const current = choices.find(
              (c) =>
                id !== undefined &&
                registration(tx, c.name).holder?.id === id &&
                (!("id" in c) || c.id === id),
            );
            if (!current || !allowed(tx, host, current)) throw fail("invalid")();
            const need = host.installation.entries
              .get(current.program)
              ?.declaration.needs.find((n) => n.service.key === service.key);
            if (!need) throw fail("invalid")();
            const supplied = host.supply(current, need.contract);
            if (supplied?.contract !== need.contract) throw fail("invalid")();
            if (key === undefined) return supplied;
            const member = memberOf(supplied, key);
            const listed = need.optional?.[key];
            if (!listed || !serving(member, listed)) throw fail("invalid")();
            return member;
          }).pipe(Effect.orDie);
          return yield* provider.call(input);
        });
      const members = Object.entries(host.optional?.get(service.key) ?? {}).map(
        ([key, contract]) => [key, { contract, call: through(key) }] as const,
      );
      context = Context.add(context, service, {
        ...Object.fromEntries(members),
        contract,
        call: through(),
      });
    }
  }
  return context;
}
/** Every installed program's declaration by its exact version, so a script can check what a process it uses serves. */
const declarationsOf = ({ programs, versions }: Installation): Declarations => {
  const known = new Map(
    programs.map((program) => {
      const { name, declaration } = Program.binding(program);
      return [JSON.stringify([name, versions.get(program)]), declaration];
    }),
  );
  return (program, version) => known.get(JSON.stringify([program, version]));
};
type Missing = Extract<Decision, { _tag: "refused" | "pending" }>;
type Outcome = Start | Missing | { readonly dispatch: Choice };
function choose(
  tx: Transaction,
  host: Host,
  saved: Book,
  file: File,
  definitions: ReadonlyMap<Name, Definition>,
  operation: "deploy" | "use",
  request: EntryId,
) {
  const visiting = new Set<Name>();
  const resolve = (name: Name): Outcome => {
    const def = definitions.get(name);
    if (!def || visiting.has(name)) return missing(name);
    const known = saved.actual.get(name);
    if (known && (operation === "deploy" || status(tx, known) !== "stopped"))
      return operation === "deploy" || allowed(tx, host, known)
        ? known
        : refused(name, denial(tx, host, known));
    if (onlyStarts(host.installation.entries.get(def.program)!.declaration))
      return refused(
        name,
        "This program works for the person who starts it. Nobody stands behind a line here.",
      );
    if (!granted(tx, host, def)) return refused(name, "Startup denied.");
    const claim = saved.pending.get(name);
    if (claim) {
      const answer = evidence(tx, host, claim.choice, claim.position);
      if (answer === "starting" || host.available(readOnly(tx)) !== true)
        return { _tag: "pending", name };
      if (!allowed(tx, host, claim.choice)) return refused(name, denial(tx, host, claim.choice));
      return { dispatch: claim.choice };
    }
    const read = registration(tx, name);
    if (read.holder || read.life.fate._tag !== "gone")
      return refused(name, "A different process holds this name.");
    const local = child(EntryName.make(operation + def.number), request);
    const declined = saved.declined.get(local);
    if (declined) return refused(name, denial(tx, host, declined, "Initialization failed."));
    visiting.add(name);
    const { needs, ...fields } = def;
    const bindings = [];
    let first: Choice | undefined;
    let waiting: Missing | undefined;
    const plan = host.installation.entries.get(def.program)?.plan;
    const borrowed = [];
    const chosen: string[] = [];
    for (const need of needs) {
      const provider = resolve(need.name);
      if ("_tag" in provider) {
        if (provider._tag === "refused") return provider;
        waiting ??= provider;
        continue;
      }
      // The first dispatch may be a grandchild of this provider.
      const target = "dispatch" in provider ? definitions.get(need.name)! : provider;
      const actor = plan?.actors.get(need.role);
      const differs =
        actor &&
        (actor.registration !== target.program
          ? "program"
          : actor.room !== target.room
            ? "room"
            : actor.version !== target.version && "version");
      // A script's own role means the project's program, unless the line's `with` chose another one.
      if (differs && !need.chosen)
        return refused(
          name,
          `Role "${need.role}" of this script means one program, and @${need.name} is not it. What differs: ${differs}.`,
        );
      if (differs) chosen.push(need.role);
      // Every operation a nested step needs of this role, before anything starts.
      const { program: registration, version } = target;
      const declaration = host.installation.entries.get(registration)?.declaration;
      for (const use of plan?.uses ?? []) {
        // The project's own program was checked with the script.
        if (differs && "defaults" in use && use.role === need.role)
          for (const asked of use.defaults ?? []) {
            const why = cannotAnswer(asked, need.name, declaration);
            if (why) return refused(name, why);
          }
        if (!("need" in use) || use.role !== need.role || use.choice._tag !== "outstanding")
          continue;
        const served = serves(use, { declaration, registration, version });
        if (Result.isFailure(served))
          return refused(name, unserved(use, need.name, served.failure));
      }
      const none =
        plan &&
        unaccepted(tx, plan.uses, Object(def.args), need.role, need.name, {
          registration,
          version,
        });
      if (none) return refused(name, none);
      if ("dispatch" in provider) {
        first ??= provider.dispatch;
        continue;
      }
      if (status(tx, provider) !== "running") waiting ??= { _tag: "pending", name: need.name };
      bindings.push({ role: need.role, name: need.name, id: provider.id });
      // A script hands every role on, its steps' operations too, so a nested step can reach its provider.
      if (plan)
        borrowed.push({
          _tag: "process" as const,
          role: need.role,
          to: {
            name: need.name,
            id: provider.id,
            room: provider.room,
            computer: host.computer.place,
          },
        });
    }
    visiting.delete(name);
    if (waiting) return waiting;
    if (first) return { dispatch: first };
    let launch;
    if (plan) {
      const args = Schema.decodeUnknownResult(
        Schema.toCodecJson(Schema.Struct(plan.declaration.args)),
        strict,
      )(def.args ?? {});
      if (Result.isFailure(args)) return refused(name, "Invalid script arguments.");
      const spec = plan.spec(name, def.room, args.success, borrowed, chosen);
      if (Result.isFailure(spec)) return refused(name, spec.failure.explanation);
      launch = spec.success.args;
    }
    const choice = {
      ...(launch ? { launch } : {}),
      ...fields,
      activation: file.request,
      deploy: file.deploy,
      request: local,
      bindings,
    };
    if (!allowed(tx, host, choice)) return refused(name, denial(tx, host, choice));
    if (host.available(readOnly(tx)) !== true) return { _tag: "pending", name };
    return { dispatch: choice };
  };
  return resolve;
}
// Save only after checking every requirement, before leaving this transaction.
function reserve(saved: Book, choice: Choice) {
  if (!saved.pending.has(choice.name)) saved.write({ _tag: "requested", choice });
  return { dispatch: choice };
}
/** A start file to accept, with what the project's programs answer from now on. */
const Deployment = Schema.Struct({ ...File.fields, answers: Schema.optionalKey(Answers) });
const Computer = Schema.Struct({
  _tag: Schema.Literal("project"),
  project: ProjectId,
  place: Process.Place,
});
export const openStartup = Effect.fnUntraced(function* (build: {
  registration: string;
  version: string;
}) {
  const input = yield* StartupHost;
  const computer = yield* Schema.decodeUnknownEffect(
    Computer,
    strict,
  )(input.computer).pipe(Effect.mapError(fail("invalid")));
  const { installation } = input;
  const root = yield* Schema.decodeUnknownEffect(Process.Id)(input.root).pipe(
    Effect.mapError(fail("invalid")),
  );
  const ledger = yield* projectWriter(input.ledger, computer.project, build);
  yield* ledger
    .append("os/code", EntryId.make(SecureRandom.uuidV4Unsafe()), {
      type: "code.loaded",
      body: { _tag: "code.loaded", ...build },
    })
    .pipe(Effect.mapError(history));
  yield* installed(installation.programs, installation.versions)
    .announce(ledger)
    .pipe(Effect.mapError(history));
  const host = { ...input, computer, ledger };
  const run = <A>(step: (tx: Transaction) => A) => transaction(ledger, step);
  yield* run((tx) => {
    const saved = recover(tx, host);
    // A provider that no longer fits stops only its own line, which says so when it is asked for again. A start that was in its init is
    // closed here, before the registry could run it: a close saved before the first ready life ends the request.
    for (const { choice, position } of saved.pending.values()) {
      if (!permits(tx, host, choice)) throw fail("invalid")();
      const { holder, life } = registration(tx, choice.name);
      if (!holder || life.closing || !unfit(host, choice)) continue;
      if (evidence(tx, host, choice, position) !== "starting") continue;
      const { process, id } = holder;
      const row = { type: "closing", body: { _tag: "closing", process, id } };
      Result.getOrThrow(
        tx.append(ProcessLedger.streamOf(process), EntryId.make("closing:" + id), row),
      );
    }
  });
  const saved = yield* reopened(ledger).pipe(
    Effect.mapError(history),
    Effect.catchDefect((cause) => Effect.fail(history(cause))),
  );
  const registry = yield* host
    .registry({
      runner: ledger,
      programs: installation.programs,
      versions: installation.versions,
      services: Context.add(capabilities(host), KnownPrograms, declarationsOf(host.installation)),
      guard: guardFor(ledger, computer, root, undefined, undefined, saved, (tx, job) =>
        started(tx, host, job),
      ),
    })
    .pipe(
      Effect.mapError(history),
      Effect.catchDefect((cause) => Effect.fail(history(cause))),
    );
  const caller = { name: "root", pid: Process.Pid.make(SecureRandom.uuidV4Unsafe()) };
  const launch = Effect.fnUntraced(function* (choice: Choice) {
    const { name, program, room, version, request } = choice;
    const entry = installation.entries.get(program)!;
    const args = choice.launch
      ? { args: choice.launch }
      : choice.args === undefined
        ? {}
        : {
            args: yield* Schema.decodeUnknownEffect(
              Schema.toCodecJson(Schema.Struct(entry.declaration.args)),
              strict,
            )(choice.args).pipe(Effect.mapError(history)),
          };
    const child: ProcessLedger.ChildSpec<Program.Any> = {
      name,
      program: entry.program,
      room,
      version,
      role: "root",
    };
    yield* run((tx) => {
      const saved = book(tx, host);
      if (!Equal.equals(saved.pending.get(name)?.choice, choice) || !allowed(tx, host, choice))
        throw history();
    });
    yield* registry
      .start(Object.assign(child, args), { id: request, root, caller })
      .pipe(Effect.catchDefect((cause) => Effect.fail(fail("unavailable")(cause))));
  });
  const deployments = yield* Semaphore.make(1);
  const deploy = Effect.fn("os.startup.deploy")(function* (input: typeof Deployment.Type) {
    const { answers, ...file } = yield* Schema.decodeUnknownEffect(
      Deployment,
      strict,
    )(input).pipe(Effect.mapError(fail("invalid")));
    const { request } = file;
    const replay = yield* run((tx) => {
      const saved = recover(tx, host);
      const old = saved.files.get(request);
      if (old && !Equal.equals([old, saved.accepted.get(request)], [file, answers]))
        throw fail("conflict")();
      if (!old) saved.write({ _tag: "activated", file, ...(answers && { answers }) });
      return saved.reports.get(request);
    });
    if (replay) return replay;
    const { definitions, faults } = review(file, installation);
    const reports: Report[] = faults.map((f) => ({
      ...f,
      status: "refused",
      reason: "Check the import or named summon.",
    }));
    for (const def of definitions.values()) {
      const { name, number, line } = def;
      for (;;) {
        const answer = yield* run((tx) => {
          const saved = recover(tx, host);
          if (saved.active?.request !== request) throw fail("conflict")();
          const result = choose(tx, host, saved, file, definitions, "deploy", request)(name);
          if ("dispatch" in result) return reserve(saved, result.dispatch);
          if ("_tag" in result)
            return {
              name,
              line,
              number,
              status: result._tag,
              ...("reason" in result ? { reason: result.reason } : {}),
            };
          const state = status(tx, result);
          const statusNow =
            state !== "running"
              ? state
              : result.activation === request
                ? "started"
                : result.line === line &&
                    result.version === def.version &&
                    result.program === def.program
                  ? "running"
                  : "changed";
          return { name, line, number, status: statusNow, actual: result } satisfies Report;
        });
        if ("dispatch" in answer) {
          yield* launch(answer.dispatch);
          continue;
        }
        reports.push(answer);
        break;
      }
    }
    reports.sort((a, b) => a.number - b.number);
    return yield* run((tx) => {
      const saved = book(tx, host);
      for (const [name, actual] of saved.actual)
        if (!definitions.has(name))
          reports.push({
            name,
            actual,
            number: actual.number,
            line: actual.line,
            status: "removed",
          });
      return saved.publish(request, reports);
    });
  }, deployments.withPermits(1));
  const checks = yield* Semaphore.make(1);
  const use = Effect.fn("os.startup.use")(function* (request: EntryId, names: readonly Name[]) {
    if (!Schema.is(EntryId)(request)) return yield* fail("invalid")();
    const required = yield* Schema.decodeUnknownEffect(Schema.Array(Process.Name))(names).pipe(
      Effect.mapError(fail("invalid")),
    );
    for (;;) {
      const outcome = yield* run((tx): Decision | { dispatch: Choice } => {
        const saved = recover(tx, host);
        const old = saved.uses.get(request);
        if (old && !Equal.equals(old, required)) throw fail("conflict")();
        const answer = saved.decisions.get(request);
        if (answer)
          return "starts" in answer ? gate(tx, host, request, answer.starts, saved.active) : answer;
        if (!old) saved.write({ _tag: "asked", request, names: required });
        const finish = (decision: Decision) => {
          if (decision._tag !== "pending") saved.write({ _tag: "accepted", request, decision });
          return decision;
        };
        const active = saved.active;
        const definitions = active
          ? review(active, installation).definitions
          : new Map<Name, Definition>();
        for (const name of required) if (!definitions.has(name)) return finish(missing(name));
        if (host.authorize(readOnly(tx), request) !== true)
          return finish(refused(required[0] ?? Process.Name.make("root"), "Launch denied."));
        const starts: Start[] = [];
        let first: Choice | undefined;
        for (const name of required) {
          const result = choose(tx, host, saved, active!, definitions, "use", request)(name);
          if ("dispatch" in result) first ??= result.dispatch;
          else if ("_tag" in result) return finish(result);
          else starts.push(result);
        }
        return first ? reserve(saved, first) : finish(gate(tx, host, request, starts, active));
      });
      if (!("dispatch" in outcome)) return outcome;
      yield* launch(outcome.dispatch);
    }
  }, checks.withPermits(1));
  const check = (tx: Transaction, request: EntryId) =>
    Result.try({
      try: () => {
        const saved = book(tx, host);
        const decision = saved.decisions.get(request);
        if (!decision) throw history();
        return "starts" in decision
          ? gate(tx, host, request, decision.starts, saved.active)
          : decision;
      },
      catch: (cause) => (Schema.is(StartupFailed)(cause) ? cause : history(cause)),
    });
  return { registry, deploy, use, check };
});
