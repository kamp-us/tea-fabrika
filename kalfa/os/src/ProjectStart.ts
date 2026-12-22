import { serves, unserved } from "@kalfa/fabsh";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Equal, Predicate, Result, Schema, Semaphore } from "effect";
import { SecureRandom } from "effect/crypto";

import { type Declarations, KnownPrograms } from "./Bindings.ts";
import { reopened } from "./Ending.ts";
import { guardFor, type Starts } from "./Execution.ts";
import { onlyStarts } from "./ScriptRunner.ts";
import {
  type Choice,
  type Decision,
  fail,
  LineClaim,
  type Start,
  StartupFailed,
  StartupHost,
} from "./Start.ts";
import { type Definition, File, type Installation, review } from "./StartFile.ts";
import { book, evidence, history, registration, type Report, transaction } from "./StartLedger.ts";
import { strict } from "./TreeLedger.ts";
import { installation as installed } from "./Versions.ts";
import { projectWriter } from "./Writers.ts";

type Name = typeof Process.Name.Type;
type Host = StartupHost["Service"];
type Book = ReturnType<typeof book>;
const readOnly = ({ get, head, read }: Transaction) => ({ get, head, read });
const refused = (name: Name, reason: string) => ({ _tag: "refused", name, reason }) as const;
type Need = Program.Declaration["needs"][number];
type Provider = Program.Provider<Program.Operation>;
/** A declaration keeps its own copy of each contract, so an author's object is the same operation by its fields. */
const serving = (value: unknown, { contract }: Need): value is Provider =>
  Predicate.hasProperty(value, "call") &&
  typeof value.call === "function" &&
  Predicate.hasProperty(value, "contract") &&
  Object.entries(contract).every(
    ([field, wanted]) =>
      Predicate.hasProperty(value.contract, field) && Equal.equals(value.contract[field], wanted),
  );
/** The project's own service for a need. */
const supplied = ({ services }: Host, need: Need) => {
  const own = services && Context.getOrUndefined(services, need.service);
  return serving(own, need) ? own : undefined;
};
/** Who answers a need: the process the line chose, or the project. One never stands in for the other. */
const providerOf = (host: Host, choice: Choice, need: Need) => {
  const { role } = need.contract;
  if (!choice.bindings.some((bound) => bound.role === role)) return supplied(host, need);
  const provider = host.supply(choice, need.contract);
  return provider?.contract === need.contract && serving(provider, need) ? provider : undefined;
};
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
const gives = (value: unknown, contract: Program.Operation): value is Provider =>
  Predicate.hasProperty(value, "contract") &&
  value.contract === contract &&
  Predicate.hasProperty(value, "call") &&
  typeof value.call === "function";
/** The optional members this project has of a need's service: those its host names, or else the listed ones its own service has. */
function optionalOf(host: Host, need: Need): Readonly<Record<string, Program.Operation>> {
  const own = supplied(host, need);
  return (
    host.optional?.get(need.service.key) ??
    Object.fromEntries(
      Object.entries(need.optional ?? {}).filter(
        ([key, contract]) => own && gives(memberOf(own, key), contract),
      ),
    )
  );
}
/**
 * Why a provider's optional members cannot be passed on, or none when they can: they are the ones the host offers, and the ones the program
 * lists. Any other would be lost to the program without a word.
 */
function misfit(host: Host, need: Need, provider: Provider) {
  const { contract, optional } = need;
  const offered = new Map<PropertyKey, Program.Operation>(Object.entries(optionalOf(host, need)));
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
      !gives(member, wanted) ||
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
    entry.declaration.needs.every((need) => providerOf(host, c, need))
  );
}
/** The reason a person reads when a program's provider does not fit, or none. Any other refusal has a reason of its own. */
function unfit(host: Host, c: Choice) {
  for (const need of host.installation.entries.get(c.program)?.declaration.needs ?? []) {
    const provider = providerOf(host, c, need);
    const reason = provider && misfit(host, need, provider);
    if (reason) return reason;
  }
  return undefined;
}
const allowed = (tx: Transaction, host: Host, c: Choice) =>
  permits(tx, host, c) && unfit(host, c) === undefined;
const denial = (tx: Transaction, host: Host, c: Choice, otherwise: string) =>
  (permits(tx, host, c) && unfit(host, c)) || otherwise;
const denied = "The project may not start this program here.";
/** Why a saved start is not allowed now: the project lost the right to it, or what it was started with is not there. */
const barred = (tx: Transaction, host: Host, name: Name, choice: Choice) =>
  refused(
    name,
    permitted(tx, host, choice.program)
      ? denial(
          tx,
          host,
          choice,
          'A program this line uses has stopped or changed. Choose another one after "with", and give the line a new name after "as".',
        )
      : denied,
  );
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
  // Programs may share a key and still differ in the contract or the members they list. No one of them speaks for the others.
  const shared = new Map<string, Need[]>();
  for (const { declaration } of host.installation.entries.values())
    for (const need of declaration.needs)
      shared.set(need.service.key, [...(shared.get(need.service.key) ?? []), need]);
  for (const needs of shared.values()) {
    const { service } = needs[0]!;
    const own = needs.flatMap((need) => supplied(host, need) ?? [])[0];
    const contract = host.contracts.get(service.key) ?? own?.contract;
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
          const partOf = (provider: Provider, need: Need) => {
            if (key === undefined) return provider;
            const member = memberOf(provider, key);
            const listed = need.optional?.[key];
            if (!listed || !gives(member, listed)) throw fail("invalid")();
            return member;
          };
          if (!current) {
            // Another process of this project, such as a room's copy, uses the project's service. A process the
            // start file ever started never does, also when its line is stopped or replaced.
            const started = Array.from(saved.starts.values()).some((start) => start.id === id);
            const need = needs.find(
              (each) =>
                supplied(host, each) &&
                !misfit(host, each, own!) &&
                (key === undefined || each.optional?.[key]),
            );
            if (id === undefined || started || !need) throw fail("invalid")();
            return partOf(own!, need);
          }
          if (!allowed(tx, host, current)) throw fail("invalid")();
          const need = host.installation.entries
            .get(current.program)
            ?.declaration.needs.find((n) => n.service.key === service.key);
          if (!need) throw fail("invalid")();
          const provider = providerOf(host, current, need);
          if (!provider) throw fail("invalid")();
          return partOf(provider, need);
        }).pipe(Effect.orDie);
        return yield* provider.call(input);
      });
    const members = needs.flatMap((need) =>
      Object.entries(optionalOf(host, need)).map(
        ([key, contract]) => [key, { contract, call: through(key) }] as const,
      ),
    );
    context = Context.add(context, service, {
      ...Object.fromEntries(members),
      contract,
      call: through(),
    });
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
        : barred(tx, host, name, known);
    if (onlyStarts(host.installation.entries.get(def.program)!.declaration))
      return refused(
        name,
        "This program works for the person who starts it. Nobody stands behind a line here.",
      );
    if (!granted(tx, host, def)) return refused(name, denied);
    const claim = saved.pending.get(name);
    if (claim) {
      const answer = evidence(tx, host, claim.choice, claim.position);
      if (answer === "starting" || host.available(readOnly(tx)) !== true)
        return { _tag: "pending", name };
      if (!allowed(tx, host, claim.choice)) return barred(tx, host, name, claim.choice);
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
    const declared = host.installation.entries.get(def.program)?.declaration.needs ?? [];
    for (const need of needs) {
      const { role, chosen: named } = need;
      if (!named) {
        const own = declared.filter(({ contract }) => contract.role === role);
        if (own.length && own.every((item) => supplied(host, item))) continue;
        if (!definitions.has(need.name) || visiting.has(need.name))
          return refused(
            need.name,
            `Nobody supplies the role "${role}". Add a summon line for @${role} or bind it with "with".`,
          );
      }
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
        if (!("need" in use) || use.role !== need.role || use.choice._tag !== "outstanding")
          continue;
        const served = serves(use, { declaration, registration, version });
        if (Result.isFailure(served))
          return refused(name, unserved(use, need.name, served.failure));
      }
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
    const unmet = declared.find((need) => !providerOf(host, choice, need))?.contract.role;
    const bound = bindings.find(({ role }) => role === unmet);
    if (bound) return refused(name, `@${bound.name} does not serve the role "${bound.role}".`);
    const reason = unfit(host, choice);
    if (reason) return refused(name, reason);
    // Every reason a person can mend was answered above.
    if (!allowed(tx, host, choice)) throw fail("invalid")();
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
  const starts: Starts = (tx, job) => started(tx, host, job);
  const registry = yield* host
    .registry({
      runner: ledger,
      programs: installation.programs,
      versions: installation.versions,
      services: Context.add(capabilities(host), KnownPrograms, declarationsOf(host.installation)),
      // Run only by a host that uses it: a host with a guard of its own indexes the saved steps under its own stamp.
      guard: reopened(ledger).pipe(
        Effect.map((saved) =>
          guardFor(ledger, computer, root, undefined, undefined, saved, starts),
        ),
        Effect.mapError(history),
        Effect.catchDefect((cause) => Effect.fail(history(cause))),
      ),
      starts,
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
    yield* registry.start(Object.assign(child, args), { id: request, root, caller }).pipe(
      Effect.provideService(LineClaim, ProcessLedger.streamOf(name)),
      Effect.catchDefect((cause) => Effect.fail(fail("unavailable")(cause))),
    );
  });
  const deployments = yield* Semaphore.make(1);
  const deploy = Effect.fn("os.startup.deploy")(function* (input: File) {
    const file = yield* Schema.decodeUnknownEffect(
      File,
      strict,
    )(input).pipe(Effect.mapError(fail("invalid")));
    const { request } = file;
    const replay = yield* run((tx) => {
      const saved = recover(tx, host);
      const old = saved.files.get(request);
      if (old && !Equal.equals(old, file)) throw fail("conflict")();
      if (!old) saved.write({ _tag: "activated", file });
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
