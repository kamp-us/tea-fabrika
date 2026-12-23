import { cannotAnswer, serves, unserved } from "@kalfa/fabsh";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Effect,
  Equal,
  Option,
  Predicate,
  Result,
  Schema,
  type Scope,
  Semaphore,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { type Declarations, KnownPrograms, lend } from "./Bindings.ts";
import { unaccepted } from "./Defaults.ts";
import { reopened } from "./Ending.ts";
import { guardFor, type Standing, type Starts } from "./Execution.ts";
import { programRights, type ProgramRights } from "./ProgramRights.ts";
import { type Absent, down, lost } from "./ProjectLines.ts";
import { scriptStart } from "./Script.ts";
import { childName, type Launch, launchOf, onlyStarts } from "./ScriptRunner.ts";
import { changeService } from "./ServiceChange.ts";
import {
  type Choice,
  type Decision,
  fail,
  LineClaim,
  type Start,
  StartupFailed,
  StartupHost,
} from "./Start.ts";
import { File, type Installation, isNative, review } from "./StartFile.ts";
import {
  book,
  endedByPerson,
  Answers,
  evidence,
  history,
  registration,
  type Report,
  transaction,
} from "./StartLedger.ts";
import { strict } from "./TreeLedger.ts";
import { choiceOf, installation as installed, readChoice } from "./Versions.ts";
import { projectWriter } from "./Writers.ts";

type Name = typeof Process.Name.Type;
type Host = Omit<StartupHost["Service"], "relationships"> & { readonly rights: ProgramRights };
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
const entriesOf = (host: Host) => [
  ...host.installation.entries.values(),
  ...(host.replacements ?? []),
];
const entryOf = (host: Host, c: { readonly program: string; readonly version?: string }) =>
  entriesOf(host).find((e) => e.source.registration === c.program && e.version === c.version);
/** What this kalfa lacks of the very program that something was started with: all of it, its version, or a step of a script. */
function absence(
  host: Host,
  saved: Pick<Choice, "program" | "launch"> & { readonly version?: string },
): Absent | undefined {
  const { program, version, launch } = saved;
  if (!entryOf(host, saved)) return host.installation.entries.has(program) ? "version" : "gone";
  return launch && !host.catalog?.select(program, version, choiceOf(launch)) ? "part" : undefined;
}
/** Whether the start file starts this version, and not a replacement that only a change may take. */
const isInstalled = (host: Host, entry: ReturnType<typeof entriesOf>[number]) =>
  host.installation.entries.get(entry.source.registration) === entry;
/** This installed program, while the project may still start it with the actions its start asks for. */
function granting(tx: Transaction, host: Host, entry: ReturnType<typeof entryOf>) {
  const scope = host.computer.project;
  const view = readOnly(tx);
  return (
    entry &&
    host.grants(view, scope, "root", ["start"]) === true &&
    host.grants(view, scope, entry.source.registration, entry.declaration.startup.actions) ===
      true &&
    entry
  );
}
/** What the project's rows do not give that this script needs, or none. It counts the scripts it calls too. */
const lacking = (host: Host, entry: ReturnType<typeof entryOf>) =>
  entry?.plan ? host.rights.missing(entry.plan.choice).join(" ") || undefined : undefined;
/** This installed program, while the project's grants and its reviewed rows let it start. */
const permitted = (tx: Transaction, host: Host, entry: ReturnType<typeof entryOf>) =>
  lacking(host, entry) === undefined && granting(tx, host, entry);
function granted(tx: Transaction, host: Host, c: Pick<Choice, "program" | "room" | "version">) {
  const entry = permitted(tx, host, entryOf(host, c));
  return entry && entry.source.room === c.room && entry;
}
type Members = Readonly<Record<string, Program.Operation>>;
type Needs = ReadonlyArray<{ readonly need: Need; readonly installed: boolean }>;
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
 * lists. Any other would be lost to the program without a word. An installed program lists the host's own contracts. A replacement is another
 * build with contracts of its own, so its provider's members have those, as its operation does.
 */
function misfit(host: Host, need: Need, provider: Provider, installed: boolean) {
  const { contract, optional } = need;
  const offered = new Map<PropertyKey, Program.Operation>(Object.entries(optionalOf(host, need)));
  const listed = new Map<PropertyKey, Program.Operation>(Object.entries(optional ?? {}));
  const told = (key: PropertyKey, how: string) =>
    `The provider for ${JSON.stringify(contract.role)} ${how}: ${JSON.stringify(String(key))}.`;
  for (const key of new Set([...offered.keys(), ...membersOf(provider)])) {
    const member = memberOf(provider, key);
    const offer = offered.get(key);
    const wanted = listed.get(key);
    if (member === undefined && !offer) continue;
    if (member === undefined) return told(key, "is missing a part this project offers");
    if (
      !offer ||
      !wanted ||
      (installed && wanted !== offer) ||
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
      if (holder?.id !== b.id || life.fate._tag !== "live") return false;
      const launch = readChoice(holder);
      return !absence(host, { ...holder, ...(launch && { launch }) });
    }) &&
    entry.declaration.needs.every((need) => providerOf(host, c, need))
  );
}
/** The reason a person reads when a program's provider does not fit, or none. Any other refusal has a reason of its own. */
function unfit(host: Host, c: Choice) {
  const entry = entryOf(host, c);
  const installed = !!entry && isInstalled(host, entry);
  for (const need of entry?.declaration.needs ?? []) {
    const provider = providerOf(host, c, need);
    const reason = provider && misfit(host, need, provider, installed);
    if (reason) return reason;
  }
  return undefined;
}
const allowed = (tx: Transaction, host: Host, c: Choice) =>
  permits(tx, host, c) && unfit(host, c) === undefined;
const denial = (tx: Transaction, host: Host, c: Choice, otherwise: string) =>
  (permits(tx, host, c) && unfit(host, c)) || otherwise;
const denied = "The project may not start this program here.";
/** Whether this process is held at this open: its history is as it was, and nothing runs it. */
const isHeld = (host: Host, id: typeof Process.Id.Type) => !!host.catalog?.waiting.has(id);
function status(tx: Transaction, host: Host, start: Start) {
  const { life, holder } = registration(tx, start.name, start.id);
  if (holder?.id !== start.id || life.closing) return "stopped";
  return life.fate._tag === "live" && !isHeld(host, start.id) ? "running" : "waiting";
}
type Reviewed = ReturnType<typeof review>;
/** Why what is behind a name does not run in this kalfa, for its own line, for a line that uses it and for a person alike. */
function downOf(
  tx: Transaction,
  host: Host,
  saved: Book,
  { definitions, faults }: Reviewed,
  name: Name,
) {
  const start = saved.actual.get(name);
  const claim = saved.pending.get(name)?.choice;
  const choice = start && status(tx, host, start) !== "stopped" ? start : claim;
  const why = choice && absence(host, choice);
  if (!why) return undefined;
  // A line whose program is not here reads as a fault, and it is still in the file.
  const fault = definitions.has(name) ? undefined : faults.find((f) => f.line === choice.line);
  return { name, fault, reason: down(name, why, definitions.has(name) || !!fault) };
}
/** The first program a saved start was given that is down here. One that has ended for good is no longer what is behind its name. */
function downUnder(tx: Transaction, host: Host, saved: Book, file: Reviewed, choice: Choice) {
  for (const bound of choice.bindings) {
    const found =
      fateOf(tx, bound) === "over" ? undefined : downOf(tx, host, saved, file, bound.name);
    if (found) return found;
  }
  return undefined;
}
/** Why a saved start is not allowed now: the project lost the right to it, or what it was started with is not there. */
function barred(tx: Transaction, host: Host, saved: Book, file: Reviewed, choice: Choice) {
  const { name } = choice;
  const entry = entryOf(host, choice);
  if (!permitted(tx, host, entry)) return refused(name, lacking(host, entry) ?? denied);
  const under = downUnder(tx, host, saved, file, choice);
  return refused(name, under?.reason ?? denial(tx, host, choice, lost));
}
/** Whether nothing starts this name again but a `use`: a person ended its first start, and no other start has held since. */
const isEnded = (tx: Transaction, host: Host, saved: Book, name: Name) =>
  !saved.actual.has(name) &&
  !saved.pending.has(name) &&
  Array.from(saved.declined.values()).some((c) => c.name === name && endedByPerson(tx, host, c));
/**
 * What became of a process a start was given. One that has ended for good is over, and a new one under its name is another process. One
 * that is away may come back: it waits for its next life, or for a member's restart once it ran out of them.
 */
function fateOf(tx: Transaction, { name, id }: Choice["bindings"][number]) {
  const { holder, life } = registration(tx, name);
  if (holder?.id !== id || life.closing || life.stopping) return "over";
  if (life.fate._tag === "live") return "live";
  return life.fate._tag === "gone" && !ProcessLedger.isHeld(life) ? "over" : "away";
}
type Job = Pick<Start, "name" | "id">;
/** The start record of this exact process, while it has not ended. */
function holding(tx: Transaction, { name, id }: Job) {
  const { holder, life } = registration(tx, name);
  // The book keeps the id of an ended process, and so does its name once it ran out of restarts.
  const open =
    life.fate._tag === "down"
      ? life.local?._tag === "restart"
      : life.fate._tag !== "gone" || !life.started;
  return holder?.id === id && !life.closing && open ? holder : undefined;
}
/**
 * The line that started this exact process, or none. The start book names its id. A line that is only reserved names no process, so it counts
 * once its own registration is there.
 */
function lineOf(tx: Transaction, host: Host, { name, id }: Job): Choice | undefined {
  const saved = book(tx, host);
  const known = saved.actual.get(name);
  if (known?.id === id) return known;
  const claim = saved.pending.get(name);
  const proof = claim && evidence(tx, host, claim.choice, claim.position);
  if (!claim || !proof || proof === "refused") return undefined;
  return proof === "starting" || proof.start.id === id ? claim.choice : undefined;
}
/** The installed program that a process runs. With the version it runs gone, the installed one speaks for it. */
const runs = (host: Host, c: { readonly program: string; readonly version?: string }) =>
  entryOf(host, c) ?? host.installation.entries.get(c.program);
/** The programs a process may run: the installed ones, and the ones an open host still holds. */
type Catalog = Pick<ReturnType<typeof installed>, "resolve">;
/**
 * What a process is, by the installed program that runs it: a script, with the launch it was started with, or a native program. `gone`: a
 * launch started it and its version is not here, so nobody can say, and no other version speaks for it. A launch alone gives no right.
 */
function kindOf(
  catalog: Catalog,
  start: ProcessLedger.Starting,
): typeof Launch.Type | "native" | "gone" {
  const program = catalog.resolve(start);
  const launch = Option.getOrUndefined(launchOf(start.args));
  if (!launch || (program && !scriptStart(program))) return "native";
  return program ? launch : "gone";
}
/** Whether this start is the script's own step: under the name the script gives that step, and of the program its launch names. */
function isStep(
  script: ProcessLedger.Starting,
  { owned }: typeof Launch.Type,
  child: ProcessLedger.Starting,
) {
  return (
    child.parent?.id === script.id &&
    child.parent.process === script.process &&
    child.room === script.room &&
    owned.some(
      ({ path, registration, version }) =>
        path.length === 1 &&
        child.process === childName(script.id, path[0]!) &&
        child.program === registration &&
        child.version === version,
    )
  );
}
/** What a process may do when only the project stands behind it. Only this function says so. */
function standing(tx: Transaction, host: Host, catalog: Catalog, job: Job): Standing {
  const holder = holding(tx, job);
  if (!holder) return "no";
  const line = lineOf(tx, host, job);
  // The version a line's process runs now says what it is and what its start asks for, also after a switch.
  const now = line ? { ...holder, version: line.version } : holder;
  const kind = kindOf(catalog, now);
  // A script acts only while its own row is there, whoever started it.
  const own = kind === "native" || (kind !== "gone" && host.rights.drives(now.program));
  if (line) return own && granting(tx, host, runs(host, line)) ? "may" : "waits";
  const { parent } = holder;
  if (!parent?.id) return "no";
  const above = { name: Process.Name.make(parent.process), id: parent.id };
  const script = holding(tx, above);
  const launch = script && kindOf(catalog, script);
  if (!launch || launch === "native") return "no";
  if (launch === "gone") return "waits";
  if (!isStep(script, launch, holder)) return "no";
  const theirs = standing(tx, host, catalog, above);
  return theirs === "may" && !own ? "waits" : theirs;
}
const startsOf = (host: Host, catalog: Catalog): Starts => {
  const script: Starts["script"] = (tx, job) => {
    const start = holding(tx, job);
    const kind = start && kindOf(catalog, start);
    return typeof kind === "object" ? kind : undefined;
  };
  return {
    script,
    acts: (tx, job) => standing(tx, host, catalog, job),
    begins: (tx, job, child) => {
      const [start, launch] = [holding(tx, job), script(tx, job)];
      return start && launch && isStep(start, launch, child)
        ? standing(tx, host, catalog, job)
        : "no";
    },
    line: (tx, job) => {
      if (!holding(tx, job) || !lineOf(tx, host, job)) return undefined;
      const row = tx.get(ProcessLedger.streamOf(job.name), EntryId.make("starting:" + job.id));
      const { identity, writer } = Option.getOrThrow(row).metadata;
      return { identity: identity!, writer: writer! };
    },
  };
};
/** No start file yet. */
const unread: Reviewed = { definitions: new Map(), faults: [] };
function gate(
  tx: Transaction,
  host: Host,
  request: EntryId,
  starts: readonly Start[],
  saved: Book,
): Decision {
  const { active } = saved;
  const file = active ? review(active, host.installation) : unread;
  const waiting = [];
  for (const s of starts) {
    const state = status(tx, host, s);
    if (state === "stopped") return { _tag: "ended", id: s.id };
    const now = saved.actual.get(s.name) ?? s;
    const below = downOf(tx, host, saved, file, s.name) ?? downUnder(tx, host, saved, file, now);
    if (below) return refused(s.name, below.reason);
    if (!file.definitions.has(s.name)) return missing(s.name);
    if (state === "waiting") waiting.push(s.id);
    if (!allowed(tx, host, now))
      return refused(
        s.name,
        denial(
          tx,
          host,
          now,
          lacking(host, entryOf(host, now)) ?? "The program no longer has its grants.",
        ),
      );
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
  const shared = new Map<string, Array<{ readonly need: Need; readonly installed: boolean }>>();
  for (const entry of entriesOf(host))
    for (const need of entry.declaration.needs)
      shared.set(need.service.key, [
        ...(shared.get(need.service.key) ?? []),
        { need, installed: isInstalled(host, entry) },
      ]);
  const checked = (contract: Program.Operation, members: Members, needs: Needs) => {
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
            const found = needs.find(({ need, installed }) => {
              const own = supplied(host, need);
              return (
                own &&
                !misfit(host, need, own, installed) &&
                (key === undefined || need.optional?.[key])
              );
            });
            if (id === undefined || started || !found) throw fail("invalid")();
            return partOf(supplied(host, found.need)!, found.need);
          }
          if (!allowed(tx, host, current)) throw fail("invalid")();
          const need = entryOf(host, current)?.declaration.needs.find(
            (n) => n.service.key === needs[0]!.need.service.key,
          );
          if (!need) throw fail("invalid")();
          const provider = providerOf(host, current, need);
          if (!provider) throw fail("invalid")();
          return partOf(provider, need);
        }).pipe(Effect.orDie);
        return yield* provider.call(input);
      });
    return {
      ...Object.fromEntries(
        Object.entries(members).map(([key, contract]) => [key, { contract, call: through(key) }]),
      ),
      contract,
      call: through(),
    };
  };
  for (const needs of shared.values()) {
    const { service } = needs[0]!.need;
    const own = needs.flatMap(({ need }) => supplied(host, need) ?? [])[0];
    const contract = host.contracts.get(service.key) ?? own?.contract;
    if (!contract) continue;
    const members = Object.assign({}, ...needs.map(({ need }) => optionalOf(host, need)));
    context = Context.add(context, service, checked(contract, members, needs));
  }
  const providers = new Map<object, Context.Context<never>>();
  for (const entry of entriesOf(host)) {
    // Every build owns its declaration objects. Supply that build's exact
    // contracts, with the same checked dispatch through its saved binding.
    // A script hands its needs to its steps, so it keeps the host's contracts: they check those.
    let local = Context.empty();
    if (!entry.plan)
      for (const need of entry.declaration.needs) {
        const { service, contract, optional = {} } = need;
        if (!Context.getOrUndefined(context, service)) continue;
        const offered = optionalOf(host, need);
        const listed = Object.entries(optional).filter(([key]) => Object.hasOwn(offered, key));
        const own = [{ need, installed: isInstalled(host, entry) }];
        local = Context.add(local, service, checked(contract, Object.fromEntries(listed), own));
      }
    providers.set(entry.program, local);
  }
  return { services: context, providers };
}
/** Every installed program's declaration by its exact version, so a script can check what a process it uses serves. */
const declarationsOf = ({
  programs,
  versions,
}: Pick<Installation, "programs" | "versions">): Declarations => {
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
  reviewed: Reviewed,
  operation: "deploy" | "use",
  request: EntryId,
) {
  const { definitions } = reviewed;
  const visiting = new Set<Name>();
  // What is down may come back, so a line waits for it. A `use` is answered at once.
  const waits = (name: Name, down: { name: Name; reason: string }) =>
    operation === "use"
      ? refused(name, down.reason)
      : ({ _tag: "pending", name: down.name } as const);
  const resolve = (name: Name): Outcome => {
    const own = downOf(tx, host, saved, reviewed, name);
    if (own) return waits(name, own);
    const def = definitions.get(name);
    if (!def || visiting.has(name)) return missing(name);
    const known = saved.actual.get(name);
    if (operation === "deploy" && isEnded(tx, host, saved, name)) return { _tag: "pending", name };
    if (known && (operation === "deploy" || status(tx, host, known) !== "stopped"))
      return operation === "deploy" || allowed(tx, host, known)
        ? known
        : barred(tx, host, saved, reviewed, known);
    if (onlyStarts(host.installation.entries.get(def.program)!.declaration))
      return refused(
        name,
        "This program works for the person who starts it. Nobody stands behind a line here.",
      );
    const rows = lacking(host, host.installation.entries.get(def.program));
    if (rows) return refused(name, rows);
    if (!granted(tx, host, def)) return refused(name, denied);
    const claim = saved.pending.get(name);
    if (claim) {
      const under = downUnder(tx, host, saved, reviewed, claim.choice);
      if (under) return waits(name, under);
      const answer = evidence(tx, host, claim.choice, claim.position);
      if (answer === "starting" || host.available(readOnly(tx)) !== true)
        return { _tag: "pending", name };
      if (!allowed(tx, host, claim.choice)) {
        const fates = claim.choice.bindings.map((bound) => fateOf(tx, bound));
        return fates.includes("away") && !fates.includes("over")
          ? { _tag: "pending", name }
          : barred(tx, host, saved, reviewed, claim.choice);
      }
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
        const there = definitions.has(need.name) || downOf(tx, host, saved, reviewed, need.name);
        if (!there || visiting.has(need.name))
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
      // Saved also when both are the same now: the project may name another one before the script first runs.
      if (need.chosen && plan) chosen.push(need.role);
      // Every operation a nested step needs of this role, before anything starts.
      const { program: registration, version } = target;
      const declaration = entryOf(host, target)?.declaration;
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
      if (status(tx, host, provider) !== "running")
        waiting ??= { _tag: "pending", name: need.name };
      bindings.push({ role: need.role, name: need.name, id: provider.id });
      // A script hands every role on, its steps' operations too, so a nested step can reach its provider.
      if (plan)
        borrowed.push(
          lend(tx, need.role, {
            name: need.name,
            id: provider.id,
            room: provider.room,
            computer: host.computer.place,
          }),
        );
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
    if (!allowed(tx, host, choice)) return barred(tx, host, saved, reviewed, choice);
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
  const replacements = [...(input.replacements ?? [])];
  const programs = [
    ...installation.programs,
    ...replacements.map((entry) => entry.program),
    ...(input.other?.keys() ?? []),
  ];
  const versions = new Map(installation.versions);
  for (const [program, version] of input.other ?? [])
    if (version !== undefined) versions.set(program, version);
  for (const entry of replacements) {
    if (!isNative(entry)) return yield* fail("invalid")();
    versions.set(entry.program, entry.version);
  }
  const catalog = input.catalog ?? installed(programs, versions);
  const { relationships = [], ...given } = input;
  const host = {
    ...given,
    computer,
    ledger,
    replacements,
    catalog,
    rights: programRights(relationships),
  };
  const run = <A>(step: (tx: Transaction) => A) => transaction(ledger, step);
  const confirmed = yield* run((tx) => {
    const saved = recover(tx, host);
    const held = new Set<typeof Process.Id.Type>();
    // A start that was cut in its init runs only as it was accepted. One that cannot now stops its own line alone, which says so when it is
    // asked for again. This is settled here, before the registry could run it.
    for (const { choice, position } of saved.pending.values()) {
      const { holder, life } = registration(tx, choice.name);
      if (!holder || life.closing || allowed(tx, host, choice)) continue;
      if (evidence(tx, host, choice, position) !== "starting") continue;
      const { process, id } = holder;
      // What is missing may come back, and then the same start goes on.
      const over =
        !!entryOf(host, choice) &&
        (choice.bindings.some((b) => fateOf(tx, b) === "over") ||
          (!absence(host, choice) && permits(tx, host, choice) && !!unfit(host, choice)));
      if (!over) {
        held.add(id);
        continue;
      }
      // Its provider never comes back, or does not fit. A close saved before the first ready life ends the request.
      const row = { type: "closing", body: { _tag: "closing", process, id } };
      Result.getOrThrow(
        tx.append(ProcessLedger.streamOf(process), EntryId.make("closing:" + id), row),
      );
    }
    return { names: new Set(saved.actual.keys()), held };
  });
  const starts = startsOf(host, catalog);
  // The startup history checks every selection on each confirmed name. A lost
  // startup stream must not let recovery accept an otherwise orphaned selection.
  const changed = yield* catalog.load(ledger, confirmed.held).pipe(Effect.mapError(history));
  for (const name of changed) if (!confirmed.names.has(name)) return yield* history();
  const { services, providers } = capabilities(host);
  const configured = { ...catalog, providers };
  const registry = yield* host
    .registry({
      runner: ledger,
      programs,
      versions,
      installation: configured,
      services: Context.add(services, KnownPrograms, declarationsOf({ programs, versions })),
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
      // A program inherits what is around it when it starts, and this host is not for programs.
      Effect.updateContext((around: Context.Context<Scope.Scope>) =>
        Context.omit(StartupHost)(around),
      ),
      Effect.mapError(history),
      Effect.catchDefect((cause) => Effect.fail(history(cause))),
    );
  const caller = { name: "root", pid: Process.Pid.make(SecureRandom.uuidV4Unsafe()) };
  const launch = Effect.fnUntraced(function* (choice: Choice) {
    const { name, room, version, request } = choice;
    const entry = entryOf(host, choice)!;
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
    const may = yield* run((tx) => {
      if (!Equal.equals(book(tx, host).pending.get(name)?.choice, choice)) throw history();
      return allowed(tx, host, choice);
    });
    // Something it needs went meanwhile. The next look at the line says what.
    if (!may) return;
    yield* registry.start(Object.assign(child, args), { id: request, root, caller }).pipe(
      Effect.provideService(LineClaim, ProcessLedger.streamOf(name)),
      Effect.catchDefect((cause) => Effect.fail(fail("unavailable")(cause))),
    );
  });
  /** What the report says of a line that did not start: its own reason, or why the program it waits for is down. */
  const told = (tx: Transaction, saved: Book, reviewed: Reviewed, result: Missing) => {
    if (result._tag === "refused") return { reason: result.reason };
    const { name } = result;
    const actual = saved.actual.get(name);
    const claim = saved.pending.get(name)?.choice;
    // One that ran out of restarts does not come back by itself, so a line that uses it hears the same.
    const ended = actual
      ? status(tx, host, actual) === "stopped" ||
        ProcessLedger.isHeld(registration(tx, name, actual.id).life)
      : isEnded(tx, host, saved, name);
    const own = downOf(tx, host, saved, reviewed, name);
    if (own) return { reason: own.reason };
    if (claim && !allowed(tx, host, claim))
      return { reason: barred(tx, host, saved, reviewed, claim).reason };
    return ended ? { reason: lost } : {};
  };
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
    const reviewed = review(file, installation);
    const { definitions, faults } = reviewed;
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
          const own = downOf(tx, host, saved, reviewed, name);
          if (own) {
            const actual = saved.actual.get(name);
            const { reason } = own;
            const report = { name, line, number, status: "waiting", reason } as const;
            return actual ? { ...report, actual } : report;
          }
          if (isEnded(tx, host, saved, name))
            return { name, line, number, status: "stopped" } satisfies Report;
          const result = choose(tx, host, saved, file, reviewed, "deploy", request)(name);
          if ("dispatch" in result) return reserve(saved, result.dispatch);
          if ("_tag" in result)
            return {
              name,
              line,
              number,
              status: result._tag,
              ...told(tx, saved, reviewed, result),
            };
          const state = status(tx, host, result);
          // It keeps its place, and does nothing by itself until the rows are back.
          const reason = state === "running" ? lacking(host, runs(host, result)) : undefined;
          if (reason)
            return {
              name,
              line,
              number,
              status: "waiting",
              reason,
              actual: result,
            } satisfies Report;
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
      const cut = Array.from(saved.pending.values(), ({ choice }) => choice);
      for (const start of [...saved.actual.values(), ...cut]) {
        const { name, line } = start;
        const actual = saved.actual.get(name);
        const own = downOf(tx, host, saved, reviewed, name);
        if (definitions.has(name) || (!("id" in start) && (actual || !own))) continue;
        const status = own?.fault ? "waiting" : "removed";
        const number = own?.fault ? own.fault.number : start.number;
        const about = { status, ...(own && { reason: own.reason }) } as const;
        reports.push({ name, line, number, ...about, ...(actual && { actual }) });
      }
      // A selection can commit between two lines. Report that start's version at publication, whoever holds its name by then.
      return saved.publish(
        request,
        reports.map((report) => {
          const actual = report.actual && saved.starts.get(report.actual.request);
          if (!actual || report.actual?.version === actual.version) return report;
          return { ...report, actual, status: "changed" as const };
        }),
      );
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
          return "starts" in answer ? gate(tx, host, request, answer.starts, saved) : answer;
        if (!old) saved.write({ _tag: "asked", request, names: required });
        const finish = (decision: Decision) => {
          if (decision._tag !== "pending") saved.write({ _tag: "accepted", request, decision });
          return decision;
        };
        const active = saved.active;
        const reviewed = active ? review(active, installation) : unread;
        for (const name of required)
          if (!reviewed.definitions.has(name)) {
            const own = downOf(tx, host, saved, reviewed, name);
            return finish(own ? refused(name, own.reason) : missing(name));
          }
        if (host.authorize(readOnly(tx), request) !== true)
          return finish(refused(required[0] ?? Process.Name.make("root"), "Launch denied."));
        const starts: Start[] = [];
        let first: Choice | undefined;
        for (const name of required) {
          const result = choose(tx, host, saved, active!, reviewed, "use", request)(name);
          if ("dispatch" in result) first ??= result.dispatch;
          else if ("_tag" in result) return finish(result);
          else starts.push(result);
        }
        return first ? reserve(saved, first) : finish(gate(tx, host, request, starts, saved));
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
        return "starts" in decision ? gate(tx, host, request, decision.starts, saved) : decision;
      },
      catch: (cause) => (Schema.is(StartupFailed)(cause) ? cause : history(cause)),
    });
  return {
    registry,
    deploy,
    use,
    check,
    changeService: changeService(host, registry, allowed),
    availability: () => Effect.map(catalog.inspect(ledger), (s) => s.report),
  };
});
