import type { Program } from "@kalfa/program";
import { Result, Schema, SchemaAST } from "effect";

import {
  Line,
  type Range,
  type Fault,
  type Reading,
  type SourceHandle,
  type Start,
  Target,
  type Text,
} from "../Syntax.ts";
import { type Answer, limits, samePublishers, type Allowance, type Hop } from "./cycles.ts";
import { fault } from "./location.ts";
import { once } from "./programs.ts";
import { attains, reaches, type Flow, type Trigger } from "./replay.ts";
import {
  actorsOf,
  conflict,
  connections as linesFor,
  fits,
  get,
  invalid,
  overlap,
  routesFor,
  unreachable,
  type Half,
  type Route,
  type Send,
} from "./routes.ts";
import { spend, tooLarge, within, type Purse, type Work } from "./work.ts";

interface Selection {
  readonly version: string;
  readonly registration: string;
  readonly declaration: Program.Declaration;
  readonly paths?: Paths;
}
interface Script {
  readonly handle: SourceHandle;
  /** The whole file, for a fault that no one line causes. */
  readonly range: Range;
  readonly declaration: Program.Declaration;
  readonly reading: Reading;
  readonly slots: readonly (Selection & { readonly start: Start })[];
  readonly roles: readonly (Selection & { readonly alias: Text })[];
  readonly inputs: ReadonlyMap<string, Send>;
  readonly routes: readonly Route[];
  /** Where each line stands that names a role with no program yet. No route stands for it. */
  readonly open: readonly Range[];
  /** Both ways of every line, also of an open one. */
  readonly lines: readonly Half[];
}
type Path = readonly number[];
interface Question {
  readonly path: Path;
  readonly line: number;
  readonly otherwise: boolean;
  readonly answer: Send;
  readonly range: Range;
  readonly publicInputs: readonly [string, ...string[]];
  // Ordinary events emitted by the same occurrence can still end an enclosing caller.
  readonly emitted: readonly string[];
}
export interface Paths extends Script {
  readonly questions: readonly Question[];
  /** What the check of the file left of its work. A later check of these paths has only this. */
  readonly rest: Work;
}
interface Connection {
  readonly paths: Paths;
  readonly bindings?: ReadonlyMap<string, string>;
  /** The running process whose lines these are. Another connection may name it as one of its roles. */
  readonly process?: string;
  readonly counts?: readonly {
    readonly path: Path;
    readonly line: number;
    readonly remaining: number;
  }[];
  readonly canAnswer?: (question: Question) => boolean;
}
export interface Options extends Omit<Connection, "paths"> {
  readonly existing?: readonly Connection[];
  /** Nobody read the jobs behind these processes yet. Who fills the roles of a script among them is asked by the check that has them. */
  readonly alone?: boolean;
}

// A derived declaration must travel with the checked file that produced it.
// Losing that evidence must never turn a script into an opaque native handler.
const scripts = new WeakMap<Program.Declaration, Paths>();
/** The checked file behind the lines of one job. */
const files = new WeakMap<Paths, Paths>();
function sameChoice({ declaration, registration, version, paths }: Selection) {
  return (
    scripts.get(declaration) === (paths && (files.get(paths) ?? paths)) &&
    (!paths ||
      (paths.declaration === declaration &&
        paths.handle.path === registration &&
        paths.handle.revision === version))
  );
}

function questionsOf(work: Purse, script: Script) {
  return Result.gen(function* () {
    const questions: Question[] = [];
    const unanswered = (at: Range, slot?: number) =>
      Result.fail(
        fault("question", "Expose the input that takes this answer.", at, {
          related: [...script.slots.entries()].flatMap(([i, { start }]) =>
            i === slot ? [start.range] : [],
          ),
        }),
      );
    const expose = (
      slot: number,
      inputs: readonly string[],
      q: Omit<Question, "publicInputs" | "emitted">,
      siblings: readonly Half[],
    ) =>
      Result.gen(function* () {
        spend(work, 1 + script.inputs.size * inputs.length + siblings.length + q.path.length);
        const [first, ...rest] = [...script.inputs]
          .filter(([, send]) => send.slot === slot && inputs.includes(send.input))
          .map(([name]) => name);
        if (!first) return yield* unanswered(q.range, slot);
        const ending = siblings.find((r) => Target.guards.ending(r.target));
        if (ending && q.path.length) return yield* invalid(ending.target.range, [q.range]);
        const emitted = siblings.flatMap((r) =>
          Target.guards.event(r.target) ? [r.target.event.text] : [],
        );
        questions.push({ ...q, publicInputs: [first, ...rest], emitted });
      });
    for (const route of script.lines) {
      const { answer, line, otherwise, target } = route;
      spend(work, 1 + script.lines.length);
      if (!Target.guards.question(target) || unreachable(route)) continue;
      // The answer goes to a role with no program yet, and no input of a script reaches a role.
      if (!answer) return yield* unanswered(target.range);
      yield* expose(
        answer.slot,
        [answer.input],
        { path: [], line, otherwise, answer, range: target.range },
        script.lines.filter(
          (r) => r.source === route.source && r.event === route.event && overlap(r, route),
        ),
      );
    }
    for (const [slot, child] of script.slots.entries()) {
      for (const q of child.paths?.questions ?? []) {
        spend(work, 1 + script.lines.length * (1 + q.emitted.length));
        yield* expose(
          slot,
          q.publicInputs,
          { ...q, path: [slot, ...q.path] },
          script.lines.filter(
            (r) => r.source === slot && q.emitted.includes(r.event) && !unreachable(r),
          ),
        );
      }
    }
    return questions;
  });
}

const input = (key: string, name: string) => key + "/in/" + name;
const event = (key: string, name: string) => key + "/out/" + name;
const root = (index: number) => "script/" + index;

// Count occurrences from zero. A fallback can first fire at its remaining
// count. A primary ending fires immediately or cannot fire until a refill.
function firstEnding(work: Purse, endings: readonly Route[], fresh: boolean) {
  spend(work, 1 + endings.length);
  let first = Infinity;
  for (const { limit, otherwise } of endings) {
    if (!limit) return 0;
    const n = fresh ? limit.count : limit.remaining;
    if (otherwise) first = Math.min(first, n);
    else if (n > 0) return 0;
  }
  return first;
}

type Endings = ReadonlyMap<string, ReadonlyMap<string, Route[]>>;
type Surviving = ReadonlyMap<string, number>;
const keyOf = ({ source, event }: Pick<Route, "source" | "event">) => source + "/" + event;
const refillKey = (route: Route) => (route.limit?.refill ? keyOf(route.limit.refill) : "");

function endingsOf(work: Purse, routes: readonly Route[], stops: (route: Route) => boolean) {
  spend(work, routes.length);
  const endings = new Map<string, Map<string, Route[]>>();
  for (const route of routes) {
    if (!stops(route)) continue;
    const trigger = keyOf(route);
    const groups = endings.get(trigger) ?? new Map<string, Route[]>();
    const key = refillKey(route);
    const group = groups.get(key) ?? [];
    group.push(route);
    groups.set(key, group);
    endings.set(trigger, groups);
  }
  return endings;
}

interface Restart {
  readonly key: string;
  readonly before: Surviving;
  readonly total: Surviving;
}

// A self-refill happens before every match. Each other surviving refill
// buys one full interval after the saved one.
function latestEnding(
  work: Purse,
  trigger: string,
  endings: Endings,
  surviving: Surviving,
  except?: string,
  restart?: Restart,
) {
  let latest = Infinity;
  spend(work);
  for (const [key, group] of endings.get(trigger) ?? []) {
    if (key === except) continue;
    const fresh = firstEnding(work, group, true);
    if (key === trigger) {
      if (fresh === 0) return 0;
      continue;
    }
    const times = surviving.get(key) ?? 0;
    // The reset itself restores the counters it names. Other counters
    // can carry a full cap across it if an earlier refill is available
    // without spending one of the turns counted in this interval.
    const prefilled =
      restart && (restart.before.get(key) ?? 0) > 0 && (restart.total.get(key) ?? 0) > times;
    const now = firstEnding(work, group, restart?.key === key);
    let end = prefilled ? Math.max(now, fresh) : now;
    if (times && fresh) {
      const clock = endings.get(key);
      // The first match can rearm the clock's primary ending. Then
      // only a refill before that match is possible.
      end =
        firstEnding(work, clock?.get(trigger) ?? [], true) === 0
          ? Math.max(end, fresh)
          : end + fresh * times;
    }
    latest = Math.min(latest, end);
  }
  return latest;
}

function survivingRefills(
  work: Purse,
  routes: readonly Route[],
  endings: Endings,
  available: Surviving,
) {
  spend(work, routes.length);
  const limits = new Map<string, number>();
  for (const route of routes) {
    const refill = route.limit?.refill;
    if (refill) limits.set(keyOf(refill), available.get(keyOf(refill)) ?? Infinity);
  }
  const total = propagate(work, limits, endings);
  type Interval = { counts: Surviving; restart: Restart | undefined };
  const saved = new Map<string, Interval>();
  const restarted = new Map<string, Interval>();
  const interval = (key: string, fresh: boolean) => {
    if (!key || !total.has(key)) return { counts: total, restart: undefined };
    const cache = fresh ? restarted : saved;
    const prior = cache.get(key);
    if (prior) return prior;
    // Stop at the same boundary for every link in the chain, including
    // clocks that are themselves refilled by other clocks.
    spend(work, 2 * total.size);
    const turns = total.get(key)!;
    const before =
      !fresh || turns === Infinity
        ? total
        : propagate(work, new Map(total).set(key, turns - 1), endings);
    const restart = fresh ? { key, before, total } : undefined;
    const counts = propagate(work, new Map(total).set(key, 0), endings, restart);
    const result = { counts, restart };
    cache.set(key, result);
    return result;
  };
  return { total, interval };
}

function propagate(work: Purse, limits: Surviving, endings: Endings, restart?: Restart) {
  const surviving = new Map<string, number>();
  const bound = (key: string) => latestEnding(work, key, endings, surviving, undefined, restart);
  // A cycle of spent clocks cannot start itself. Add each clock once,
  // when a first surviving turn becomes possible.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [key, limit] of limits) {
      spend(work);
      if (!limit || surviving.has(key) || bound(key) === 0) continue;
      surviving.set(key, limit);
      changed = true;
    }
  }
  // Propagate finite limits. A trip around a cycle can only add to a
  // bound, so a tighter one always comes from a path without repeats.
  changed = true;
  while (changed) {
    changed = false;
    for (const [key, limit] of surviving) {
      const end = bound(key);
      if (end >= limit) continue;
      surviving.set(key, end);
      changed = true;
    }
  }
  return surviving;
}

const isFinal = (schema: Schema.Top) => Schema.resolveAnnotations(schema)?.final === true;
const singleUse = (route: Route) => route.event === "ended" || isFinal(route.schema);

// Only counters with the same refill have to start over together.
function lifetime(
  work: Purse,
  route: Route,
  endings: Endings,
  surviving: ReturnType<typeof survivingRefills>,
  available: number,
) {
  if (unreachable(route)) return;
  const { limit, otherwise } = route;
  const own = refillKey(route);
  const trigger = keyOf(route);
  const shared = endings.get(trigger)?.get(own) ?? [];
  // The earliest possible match in either interval is enough. Later
  // matches cannot outlive an ending forced on or before the first one.
  let status: "last" | undefined;
  const intervals = own === trigger ? [true] : surviving.total.get(own) ? [false, true] : [false];
  for (const fresh of intervals) {
    const n = limit && (fresh ? limit.count : limit.remaining);
    if (!otherwise && n === 0) continue;
    const start = otherwise ? n! : 0;
    const { counts, restart } = surviving.interval(own, fresh);
    const latest = latestEnding(work, trigger, endings, counts, own, restart);
    const end = Math.min(latest, firstEnding(work, shared, fresh));
    if (start > end || start >= available) continue;
    if (start < end) return "live";
    status = "last";
  }
  return status;
}

// A matching line can fire once per occurrence, including the one
// that ends this owner. A final source event itself can occur only once.
function occurrencesOf(
  work: Purse,
  route: Route,
  endings: Endings,
  surviving: Surviving,
  source: number,
) {
  const trigger = keyOf(route);
  const end = latestEnding(work, trigger, endings, surviving);
  let live = Math.min(source, end);
  let total = Math.min(source, end + 1);
  const key = refillKey(route);
  const refills = surviving.get(key);
  const shared = endings.get(trigger)?.get(key);
  if (route.limit && !route.otherwise && refills && key !== trigger && shared) {
    // An ending reset with the retry can only fire in the last interval.
    // Each earlier interval contributes at most its surviving selections.
    const saved = Math.min(route.limit.remaining, firstEnding(work, shared, false));
    const fresh = firstEnding(work, shared, true);
    const repeated = fresh ? Math.min(route.limit.count, fresh) * refills : 0;
    const terminal = route.limit.count > fresh ? 1 : 0;
    live = Math.min(live, saved + repeated);
    total = Math.min(total, saved + repeated + terminal);
  }
  return { live, total };
}

// A caller may receive the last notice even though its producer cannot
// reply. Keep the prefix that leaves each nested recipient available.
type Prefix = { readonly count: number; readonly range: Range };
// The same last turn can reach several ordinary events before a caller
// combines them again. Keep the producer and winning occurrence together.
type Answers = Map<string, Map<string, number>>;

function addAnswer(answers: Answers, producer: string, turn: string, count: number) {
  if (!count) return;
  const turns = answers.get(producer) ?? new Map<string, number>();
  turns.set(turn, (turns.get(turn) ?? 0) + count);
  answers.set(producer, turns);
}

function answerCount(work: Purse, answers: Answers) {
  let count = 0;
  for (const turns of answers.values()) {
    spend(work, 1 + turns.size);
    let most = 0;
    for (const n of turns.values()) most = Math.max(most, n);
    count += most;
  }
  return count;
}

function finalAnswer(
  work: Purse,
  id: string,
  name: string,
  final: boolean,
  emission?: Emission,
): Answer | undefined {
  if (final && !emission) return { producer: id, turns: new Map([[event(id, name), 1]]) };
  // Keep a winning turn only when its producer accounts for the whole event.
  if (emission?.answers.size === 1 && emission.total === answerCount(work, emission.answers)) {
    for (const [producer, turns] of emission.answers) return { producer, turns };
  }
}

interface Emission {
  readonly answers: Answers;
  readonly total: number;
  readonly before: ReadonlyMap<string, Prefix>;
  readonly publishers: readonly string[] | undefined;
}
type Emissions = Map<string, Map<string, Emission>>;
// The most times a script can say one event while it has said an earlier one at most `most` times.
// With `again`, count only between two sayings of the earlier one, when any cap may already be spent.
type Within = (earlier: string, event: string, most: number, again?: boolean) => number;
type Orders = Map<string, Within>;

function orderOf(
  work: Purse,
  active: readonly Active[],
  ids: readonly string[],
  orders: Orders,
): Within {
  const saying = (name: string) => {
    spend(work, 1 + active.length);
    return active.filter(
      ({ route: { target } }) => "event" in target && target.event.text === name,
    );
  };
  return (earlier, event, most, again = false) => {
    // How often a source can speak before some line of it has said the earlier event too often.
    const turnsOf = (trigger: Pick<Route, "source" | "event">, to?: Route) => {
      let turns = Infinity;
      for (const { route: from } of saying(earlier)) {
        if (from.source !== trigger.source || Target.guards.ending(from.target)) continue;
        const { limit, otherwise } = from;
        let before = most;
        if (limit && refillKey(from) !== keyOf(from)) {
          if (again) before = otherwise && !limit.refill ? most : Infinity;
          else if (!otherwise) before = most < limit.remaining ? most : Infinity;
          else before = limit.refill ? Infinity : most + limit.remaining;
        }
        if (from.event !== trigger.event)
          before =
            orders.get(ids[trigger.source]!)?.(from.event, trigger.event, before, again) ??
            Infinity;
        // In the turn that says it once too often, the lines above still speak first.
        else if (to && (again || (!Target.guards.ending(to.target) && to.line < from.line)))
          before++;
        turns = Math.min(turns, before);
      }
      return turns;
    };
    const refills = (route: Route) => (route.limit?.refill ? turnsOf(route.limit.refill) : 0);
    let times = 0;
    for (const { route: to, maximum } of saying(event)) {
      let turns = turnsOf(to, to);
      // A line that ends this script on the same event stops this one too.
      spend(work, active.length);
      for (const { route: end } of active) {
        if (keyOf(end) !== keyOf(to) || !Target.guards.ending(end.target)) continue;
        const { limit, otherwise } = end;
        if (!limit || !otherwise || refillKey(end) === keyOf(end)) continue;
        const allowed = again ? limit.count : limit.remaining;
        turns = Math.min(turns, allowed + refills(end) * limit.count + 1);
      }
      const { limit, otherwise } = to;
      if (limit && otherwise) turns -= again ? 0 : limit.remaining;
      else if (limit && refillKey(to) !== keyOf(to)) {
        let cap = (again ? limit.count : limit.remaining) + refills(to) * limit.count;
        if (again && !limit.refill) {
          // The earlier event has its own first turns. Nothing this line said on those comes after the last of them.
          const beside = saying(earlier).flatMap(({ route: r }) =>
            keyOf(r) === keyOf(to) && r.limit && !r.otherwise ? [r.limit.remaining] : [],
          );
          cap = Math.max(1, limit.remaining - Math.max(0, ...beside));
        }
        turns = Math.min(turns, cap);
      }
      times += Math.max(0, Math.min(turns, maximum));
    }
    return times;
  };
}
interface Active {
  readonly route: Route;
  readonly maximum: number;
}

interface Contribution extends Emission {
  readonly live: number;
  readonly from: string;
  readonly range: Range;
  readonly cause: Answer | undefined;
}

function summarize(
  work: Purse,
  owner: string,
  last: string,
  lines: readonly Contribution[],
): Emission {
  const before = new Map<string, Prefix>();
  const answers: Answers = new Map();
  let ordinary = 0;
  for (const line of lines) {
    ordinary += line.live - answerCount(work, line.answers);
    spend(work, 1 + line.before.size + (line.publishers?.length ?? 0));
    for (const [producer, turns] of line.answers)
      for (const [turn, count] of turns) addAnswer(answers, producer, turn, count);
    for (const [key, prefix] of line.before) before.set(key, prefix);
  }
  const live = ordinary + answerCount(work, answers);
  const terminal = lines.filter((line) => line.total > line.live);
  // One name for this last turn, whichever event of it a caller hears.
  for (const { cause, from, live, total } of terminal) {
    const [turn, ...rivals] = cause?.turns.keys() ?? [];
    const known = cause && turn !== undefined && !rivals.length;
    addAnswer(answers, known ? cause.producer : last, known ? turn : from, total - live);
  }
  const total = ordinary + answerCount(work, answers);
  for (const [key, prefix] of before) {
    let count = 0;
    spend(work, lines.length);
    for (const line of lines) count += line.before.get(key)?.count ?? line.total;
    before.set(key, { count: Math.min(total, count), range: prefix.range });
  }
  if (terminal[0]) before.set(owner, { count: live, range: terminal[0].range });
  const first = lines[0]?.publishers;
  const publishers =
    first && lines.every((line) => samePublishers(first, line.publishers))
      ? [...first, owner]
      : undefined;
  return { total, before, answers, publishers };
}

const unsaid = (role: string, range: Range) =>
  Result.fail(
    fault(
      "binding",
      `This start does not say which process "@${role}" is, and this line needs it.`,
      range,
    ),
  );

/** The process behind one role: its key, the program chosen for it, and what its own roles are. */
interface Role {
  readonly key: string;
  readonly selected?: Selection | undefined;
  /** This launch says which process it is. */
  readonly known: boolean;
  readonly roles: Roles;
}
type Roles = (role: string) => Role;

// Whoever started a borrowed script filled its roles. Nobody here knows them, so they share no name with anyone else's.
const apart =
  (owner: string, known: boolean): Roles =>
  (role) => {
    const key = owner + "/role/" + role;
    return { key, known, roles: apart(key, known) };
  };

/** Each connection's key and roles. A role that is another connection's process has the roles that process was given. */
function startsOf(connections: readonly Connection[], alone = false) {
  const running = new Map(
    connections.flatMap(({ process }, i) => (process === undefined ? [] : [[process, i] as const])),
  );
  const starts = connections.map(({ process, bindings }, index) => {
    const key = process === undefined ? root(index) : "process/" + process;
    const roles: Roles = (role) => {
      const id = bindings?.get(role);
      if (id === undefined) return apart(key, false)(role);
      const at = running.get(id);
      const own = "process/" + id;
      return {
        key: own,
        known: true,
        roles: at === undefined ? apart(own, alone) : starts[at]!.roles,
      };
    };
    return { key, roles };
  });
  return starts;
}

// A called script sees its own role names. Its caller can supply each one from an earlier step, another role of the
// caller, or the role of the same name.
function rolesFor(work: Purse, paths: Paths, slot: number, owner: string, outer: Roles): Roles {
  const { slots, roles } = paths;
  const bindings = slots[slot]?.start.bindings ?? [];
  return (role) => {
    spend(work, 1 + bindings.length + slots.length + roles.length);
    const name = bindings.find((b) => b.field.text === role)?.value.text;
    if (name === undefined) return outer(role);
    const step = slots.slice(0, slot).findIndex((s) => s.start.alias?.text === name);
    if (step >= 0)
      return {
        key: owner + "/" + step,
        selected: slots[step],
        known: true,
        roles: rolesFor(work, paths, step, owner, outer),
      };
    const from = outer(name);
    return {
      ...from,
      selected: from.selected ?? roles.find((r) => r.alias.text === name),
    };
  };
}

const touches = (route: Route, slot: number) =>
  route.source === slot || route.send?.slot === slot || route.limit?.refill?.source === slot;

// The program `with` chose has its own declaration. Its events must fit what the script reads, and its inputs must
// accept what the script sends.
function supports(work: Purse, route: Route, slot: number, by: Program.Declaration) {
  const refill = route.limit?.refill;
  if (route.source === slot && route.event !== "ended") {
    const field = get(by.events, route.event);
    if (!field || isFinal(field) !== isFinal(route.schema) || !fits(field, route.schema, work))
      return false;
  }
  if (refill?.source === slot && refill.event !== "ended") {
    const field = get(by.events, refill.event);
    if (!field || isFinal(field) !== refill.final) return false;
  }
  if (route.send?.slot === slot) {
    const field = get(by.inputs, route.send.input);
    if (!field || !fits(route.send.schema, field, work)) return false;
  }
  return true;
}

type Saved = Map<string, Map<number, number>>;

// Resolve every supplied path before expanding any listener. A missing fact
// is not a fresh allowance if another listener knows the saved counter.
function savedCounts(
  work: Purse,
  connections: readonly Connection[],
  starts: ReturnType<typeof startsOf>,
) {
  const saved: Saved = new Map();
  for (const [index, connection] of connections.entries()) {
    for (const { path, line, remaining } of connection.counts ?? []) {
      spend(work);
      let paths: Paths | undefined = connection.paths;
      let { key: owner, roles } = starts[index]!;
      for (const slot of path) {
        if (!paths) break;
        spend(work);
        const role: Paths["roles"][number] | undefined = paths.roles[slot - paths.slots.length];
        const from: Role = role
          ? roles(role.alias.text)
          : {
              key: owner + "/" + slot,
              known: true,
              roles: rolesFor(work, paths, slot, owner, roles),
            };
        paths = (from.selected ?? role ?? paths.slots[slot])?.paths;
        owner = from.key;
        roles = from.roles;
      }
      spend(work, paths?.routes.length);
      const route = paths?.routes.find((r) => r.limit && r.line === line);
      if (!route) continue;
      const whole = Number.isInteger(remaining) && remaining >= 0;
      if (!whole || remaining > route.limit!.count) return invalid(route.range);
      const lines = saved.get(owner) ?? new Map<number, number>();
      const prior = lines.get(line);
      if (prior !== undefined && prior !== remaining) return invalid(route.range);
      lines.set(line, remaining);
      saved.set(owner, lines);
    }
  }
  return Result.succeed(saved);
}

function activeRoutes(
  work: Purse,
  routes: readonly Route[],
  ids: readonly string[],
  saved: ReadonlyMap<number, number> | undefined,
  emissions: Emissions,
  orders: Orders,
  stops: (route: Route) => boolean,
) {
  const slot = (i: number) => {
    spend(work, ids.length);
    return ids.indexOf(ids[i]!);
  };
  const bound = routes.map((r) => {
    const source = slot(r.source);
    if (!r.limit) return { ...r, source };
    const { count, refill: named } = r.limit;
    const refill = named && { ...named, source: slot(named.source) };
    // A producer says nothing after its final answer, so that answer never refills a line on another of its events.
    const spent = refill?.final && refill.source === source && refill.event !== r.event;
    const limit = {
      count,
      remaining: saved?.get(r.line) ?? count,
      ...(refill && !spent ? { refill } : {}),
    };
    return { ...r, source, limit };
  });
  const endings = endingsOf(work, bound, stops);
  const available = new Map<string, number>();
  const supply = (trigger: Pick<Route, "source" | "event">, final: boolean) => {
    const n = emissions.get(ids[trigger.source]!)?.get(trigger.event)?.total ?? Infinity;
    available.set(keyOf(trigger), final ? Math.min(1, n) : n);
  };
  for (const r of bound) {
    supply(r, singleUse(r));
    if (r.limit?.refill) supply(r.limit.refill, r.limit.refill.final);
  }
  // A child's own earlier event can end this script before it hears a later one.
  const first = survivingRefills(work, bound, endings, available);
  for (const { source, event } of bound.flatMap((r) => [
    r,
    ...(r.limit?.refill ? [r.limit.refill] : []),
  ])) {
    const within = orders.get(ids[source]!);
    if (!within) continue;
    spend(work, bound.length);
    for (const { source: other, event: earlier } of bound) {
      if (other !== source || earlier === event) continue;
      const trigger = keyOf({ source, event: earlier });
      if (!endings.has(trigger)) continue;
      const key = keyOf({ source, event });
      const heard = (refills: Surviving) =>
        within(earlier, event, latestEnding(work, trigger, endings, refills));
      // The later event cannot put off this ending before it is first heard itself.
      const alone = heard(first.interval(key, false).counts);
      available.set(key, alone && Math.min(available.get(key)!, heard(first.total)));
    }
  }
  const surviving = survivingRefills(work, bound, endings, available);
  // The child that spends a cap may also refill it too often for the fallback ever to be reached.
  const outlasts = ({ source, event, limit, otherwise }: Route) => {
    const within = orders.get(ids[source]!);
    if (!otherwise || !within || limit?.refill?.source !== source) return true;
    const spent = (again: boolean) => within(limit.refill!.event, event, 0, again);
    return spent(false) > limit.remaining || spent(true) > limit.count;
  };
  const active = bound.flatMap((route) => {
    const source = available.get(keyOf(route))!;
    const status = lifetime(work, route, endings, surviving, source);
    if (!status || !outlasts(route)) return [];
    const refills = surviving.total.get(refillKey(route)) ?? 0;
    const occurrences = occurrencesOf(work, route, endings, surviving.total, source);
    const { limit, otherwise } = route;
    const selected = (n: number) => {
      if (!limit || refillKey(route) === keyOf(route)) return n;
      if (otherwise) return Math.max(0, n - limit.remaining);
      return Math.min(n, limit.remaining + refills * limit.count);
    };
    const maximum = status === "last" ? 1 : selected(occurrences.total);
    const live = status === "last" ? 0 : selected(occurrences.live);
    const before = new Map<string, Prefix>();
    const producer = ids[route.source]!;
    const sourceEvent = emissions.get(producer)?.get(route.event);
    spend(work, sourceEvent?.before.size);
    for (const [owner, prefix] of sourceEvent?.before ?? []) {
      const count = selected(Math.min(prefix.count, occurrences.total));
      if (count < maximum) before.set(owner, { ...prefix, count });
    }
    const answers: Answers = new Map();
    if (sourceEvent) {
      const ordinary = sourceEvent.total - answerCount(work, sourceEvent.answers);
      for (const [producer, turns] of sourceEvent.answers) {
        for (const [turn, count] of turns) {
          const keep =
            Math.min(live, selected(ordinary + count)) - Math.min(live, selected(ordinary));
          if (keep > 0) addAnswer(answers, producer, turn, keep);
        }
      }
      // A local cap can cover less than the combined answers of independent
      // producers. That shared allowance is not owed to any one of them.
      if (answerCount(work, answers) > live) answers.clear();
    } else if (singleUse(route)) {
      addAnswer(answers, producer, event(producer, route.event), live);
    }
    const finalSource = finalAnswer(work, producer, route.event, singleUse(route), sourceEvent);
    const publishers = !sourceEvent || singleUse(route) ? [producer] : sourceEvent.publishers;
    const refill = limit?.refill;
    const clock = refill ? ids[refill.source]! : "";
    const clockEvent = refill && emissions.get(clock)?.get(refill.event);
    const finalClock = refill && finalAnswer(work, clock, refill.event, refill.final, clockEvent);
    const retired = refill?.final
      ? [clock]
      : [
          finalClock?.producer,
          ...[...(clockEvent?.before ?? [])].flatMap(([id, prefix]) => (prefix.count ? [] : [id])),
        ];
    spend(work, (publishers?.length ?? 0) * (1 + retired.length));
    const clockIndex = publishers ? publishers.findIndex((id) => retired.includes(id)) : -1;
    // A child cannot publish a new ordinary event after its final one.
    // Compare the relays too, since two routes can deliver in a different order.
    const retiresSource =
      clockIndex >= 0 &&
      samePublishers(
        publishers!.slice(clockIndex),
        refill?.final ? [clock] : clockEvent?.publishers,
      );
    const savedOccurrences =
      !otherwise && refills && (finalClock || clockEvent?.answers.size) && !finalSource
        ? occurrencesOf(
            work,
            route,
            endings,
            surviving.interval(refillKey(route), false).counts,
            source,
          )
        : undefined;
    return [
      {
        route,
        last: status === "last",
        maximum,
        answers,
        live,
        before,
        refills,
        occurrences,
        savedOccurrences,
        finalSource,
        finalClock,
        mixedSource:
          !finalSource &&
          (!!sourceEvent?.answers.size || !publishers || (clockIndex >= 0 && !retiresSource)),
        retiresSource,
        publishers,
      },
    ];
  });
  const fatal = new Map(
    bound.map((r) => [
      event(ids[r.source]!, r.event),
      latestEnding(work, keyOf(r), endings, surviving.total) + 1,
    ]),
  );
  return { active, fatal, order: orderOf(work, active, ids, orders) };
}

// A name is part of a key that is built and looked up again in each script. Only a very long one takes a step of its own.
const longName = (name: string) => name.length >> 4;
const letters = once(({ inputs, events }: Program.Declaration) =>
  [...Object.keys(inputs), ...Object.keys(events)].reduce((sum, name) => sum + longName(name), 0),
);
function expand(
  work: Purse,
  connection: Connection,
  start: ReturnType<typeof startsOf>[number],
  hops: Hop[],
  caps: Allowance[],
  emissions: Emissions,
  orders: Orders,
  certain: Certain,
  counts: Saved,
  flows: Flow[],
  triggers: Trigger[],
  counting: boolean,
) {
  const { canAnswer } = connection;
  let clash: ReturnType<typeof invalid> | undefined;
  const delegated = connection.paths.questions.filter((q) => canAnswer?.(q));
  const visit = (paths: Paths, path: Path, key: string, roles: Roles, parent?: string) => {
    // A borrowed script owns one set of counters across all listeners.
    // Each owned start already has a distinct key under its parent.
    if (emissions.has(key)) return;
    const emitted = new Map<string, Emission>();
    const contributions = new Map<string, Contribution[]>();
    emissions.set(key, emitted);
    const ids: string[] = [];
    const at = path.join("/");
    spend(work, 10 + path.length);
    const question = (route: Route) => {
      if (!route.answer) return false;
      spend(work, delegated.length);
      return !delegated.some(
        (q) => q.line === route.line && q.otherwise === route.otherwise && q.path.join("/") === at,
      );
    };
    const add = (child: Selection, id: string, range: Range, roles: Roles, owner?: string) => {
      ids.push(id);
      const { inputs, events } = child.declaration;
      const said = child.paths ? [] : Object.entries(events);
      spend(work, 1 + said.length * (1 + Object.keys(inputs).length) + letters(child.declaration));
      if (!emissions.has(id)) {
        triggers.push({ producer: id, event: "ended", final: true });
        for (const [event, schema] of said)
          triggers.push({ producer: id, event, final: isFinal(schema) });
      }
      if (child.paths) visit(child.paths, [...path, ids.length - 1], id, roles, owner);
      else
        for (const name of Object.keys(inputs)) {
          for (const [out, schema] of said) {
            hops.push({
              owner: id,
              from: input(id, name),
              to: event(id, out),
              range,
              opaque: true,
              terminal: isFinal(schema),
            });
          }
        }
    };
    for (const [i, child] of paths.slots.entries())
      add(child, key + "/" + i, child.start.range, rolesFor(work, paths, i, key, roles), key);
    for (const child of paths.roles) {
      const from = roles(child.alias.text);
      const { selected } = from;
      const slot = ids.length;
      spend(work, paths.routes.length);
      const touching = paths.routes.filter((r) => touches(r, slot));
      if (!touching[0]) {
        ids.push(from.key);
        continue;
      }
      if (connection.bindings && !from.known) clash ??= unsaid(child.alias.text, touching[0].range);
      const wrong =
        selected &&
        selected.declaration !== child.declaration &&
        touching.find((r) => !supports(work, r, slot, selected.declaration));
      if (wrong) clash ??= invalid(wrong.range);
      add(selected ?? child, from.key, child.alias.range, from.roles);
    }
    spend(work, paths.inputs.size);
    for (const [name, send] of paths.inputs)
      hops.push({
        owner: key,
        from: input(key, name),
        to: input(ids[send.slot]!, send.input),
        range: send.range,
      });
    const origin = (source: number, name: string) => event(ids[source]!, name);
    const saved = counts.get(key);
    flows.push({ key, ids, routes: paths.routes, saved, asks: question });
    const { active, order, fatal } = activeRoutes(
      work,
      paths.routes,
      ids,
      saved,
      emissions,
      orders,
      // The turn that opens a question still makes its sends, and the count stops there.
      (route) => Target.guards.ending(route.target) || (counting && question(route)),
    );
    orders.set(key, order);
    for (const { route } of active) {
      if (!("event" in route.target)) continue;
      const from = origin(route.source, route.event);
      const said = { owner: key, route, to: event(key, route.target.event.text) };
      certain.says.set(from, certain.says.get(from) ?? []);
      certain.says.get(from)!.push(said);
    }
    for (const [trigger, by] of fatal) {
      certain.ends.set(trigger, certain.ends.get(trigger) ?? []);
      certain.ends.get(trigger)!.push({ owner: key, by });
    }
    // One native child alone can bring this script to its last turn. That turn is then rival to the child's own answers.
    // A script's events do not name its turns, so one turn of it could look like two rivals.
    const enders = new Set(
      active.flatMap((a) => (a.occurrences.total > a.occurrences.live ? [a.route.source] : [])),
    );
    const [ender = -1] = enders;
    const last =
      enders.size === 1 && paths.slots[ender] && !paths.slots[ender].paths ? ids[ender]! : key;
    const mayEnd = ({ target }: Route) => Target.guards.ending(target);
    const seen: Route[] = [];
    for (const {
      route: r,
      last: ends,
      maximum,
      answers,
      live,
      before,
      refills,
      occurrences,
      savedOccurrences,
      finalSource,
      finalClock,
      mixedSource,
      retiresSource,
      publishers,
    } of active) {
      const earlier = conflict(seen, r, work);
      if (earlier) clash ??= invalid(r.target.range, [earlier.target.range]);
      seen.push(r);
      // The scans below read every line of this script for each of its lines.
      spend(work, 5 + 2 * active.length + paths.routes.length + before.size + path.length);
      spend(work, longName(r.event));
      const { line, limit, source, target, otherwise, answer } = r;
      const from = origin(source, r.event);
      if ("event" in target) {
        const name = target.event.text;
        const lines = contributions.get(name) ?? [];
        const ending = active.find(
          ({ route }) =>
            route.source === source &&
            route.event === r.event &&
            Target.guards.ending(route.target) &&
            overlap(route, r),
        );
        const range = ending?.route.target.range ?? target.range;
        lines.push({
          from,
          live,
          total: maximum,
          range,
          before,
          answers,
          publishers,
          cause: finalSource,
        });
        contributions.set(name, lines);
      }
      const to = r.send ?? answer;
      const destination = to
        ? input(ids[to.slot]!, to.input)
        : event(key, "event" in target ? target.event.text : "");
      const refill = limit?.refill;
      const sourceOfRefill = refill && origin(refill.source, refill.event);
      let allowance: Allowance | undefined;
      if (limit && !otherwise) {
        const fallback = paths.routes.find((f) => f.line === line && f.otherwise)!;
        allowance = {
          source: from,
          path,
          line,
          range: r.range,
          ...(sourceOfRefill ? { refill: sourceOfRefill } : {}),
          owner: key,
          ...(parent ? { parent } : {}),
          producer: ids[source]!,
          ...(finalSource ? { answer: finalSource } : {}),
          ...(finalClock ? { clock: finalClock } : {}),
          ...(mixedSource ? { mixedSource } : {}),
          ...(retiresSource ? { retiresSource } : {}),
          finalRefill: refill?.final ?? false,
          ...(Number.isFinite(occurrences.total) ? { occurrences: occurrences.total } : {}),
          ...(occurrences.total > occurrences.live ? { last } : {}),
          ...(savedOccurrences ? { savedOccurrences } : {}),
          ...(Number.isFinite(refills) ? { survivingRefills: refills } : {}),
          count: limit.count,
          remaining: limit.remaining,
          stops: Target.guards.ending(fallback.target) || question(fallback),
          automatic: !!to && !question(r),
        };
        caps.push(allowance);
      }
      // Count a send on the last turn, but its owner cannot hear the reply.
      if (r.send && ends) continue;
      hops.push({
        owner: key,
        from,
        to: destination,
        range: target.range,
        route: r,
        notice: "event" in target,
        spares: !ends && !active.some(({ route }) => mayEnd(route) && keyOf(route) === keyOf(r)),
        question: question(r),
        answer: !!answer,
        finite: Number.isFinite(maximum),
        terminal: ends,
        // At an input, even one stranded question is invalid. A forwarded event keeps
        // the live prefix until its caller selects a branch, unless none is left.
        closed: [...before]
          .filter(([, prefix]) => to || !prefix.count)
          .map(([owner, { range, count }]) => ({ owner, range, always: !count })),
        ...(allowance ? { allowance } : {}),
      });
    }
    for (const name of Object.keys(paths.declaration.events))
      emitted.set(name, summarize(work, key, last, contributions.get(name) ?? []));
  };
  visit(connection.paths, [], start.key, start.roles);
  return clash ?? Result.void;
}

interface Outcome {
  readonly event: string;
  readonly final: boolean;
  readonly via: readonly Range[];
  readonly unverified: readonly Range[];
}

function carriesCommit(work: Purse, schema: Program.Declaration["events"][string]) {
  return routesFor(schema, work)?.every((fields) => {
    const commit = fields.get("commit");
    return (
      commit &&
      !SchemaAST.isOptional(commit.ast) &&
      SchemaAST.isString(SchemaAST.toType(commit.ast))
    );
  });
}

interface Saying {
  readonly owner: string;
  readonly route: Route;
  readonly to: string;
}
// What each occurrence of an event makes a listener say, and the occurrence that surely ends that listener.
interface Certain {
  readonly says: Map<string, Saying[]>;
  readonly ends: Map<string, { readonly owner: string; readonly by: number }[]>;
}

// How often a line has surely taken this branch once its source has spoken n times.
function timesTaken(route: Route, n: number) {
  const { limit, otherwise } = route;
  if (!limit || refillKey(route) === keyOf(route)) return n;
  if (!otherwise) return Math.min(n, limit.remaining);
  return limit.refill ? 0 : Math.max(0, n - limit.remaining);
}
// Two caps with one refill run down together, so the smaller is spent whenever the larger is.
const spentWith = (a: Route, b?: Route) =>
  !!a.otherwise &&
  !!b?.otherwise &&
  !!a.limit?.refill &&
  refillKey(a) === refillKey(b) &&
  a.limit.remaining <= b.limit!.remaining &&
  a.limit.count <= b.limit!.count;

type Said = ReadonlyMap<string, number>;
interface Trace {
  readonly at: string;
  // How often each event has surely been said by now, this one included, and by the end of its turn.
  readonly said: Said;
  readonly turn: Said;
  // Scripts that said this event, or an event behind it, in a turn that cannot be their last.
  readonly spared: readonly string[];
  readonly ended: readonly string[];
  readonly via: readonly Range[];
  readonly unverified: readonly Range[];
}

// A public input forwards through one slot per level until a native step
// receives it. Every step on this chain must still be able to take the input.
function recipients(work: Purse, at: string, hops: readonly Hop[]) {
  const owners = new Set<string>();
  for (;;) {
    spend(work, hops.length);
    const next = hops.find((h) => h.from === at);
    if (!next) break;
    owners.add(next.owner);
    if (next.opaque) break;
    at = next.to;
  }
  return owners;
}

function covers(work: Purse, a: Said, b: Said) {
  spend(work, 1 + a.size);
  return [...a].every(([event, n]) => n <= (b.get(event) ?? 0));
}
const start = (at: string) => ({
  at,
  said: new Map([[at, 1]]),
  turn: new Map([[at, 1]]),
  spared: [],
});

function follow(
  work: Purse,
  { says }: Certain,
  prior: Trace,
  { owner, from, to, route, notice }: Hop,
) {
  // A fallback waits for the turn after its last allowed one.
  const wait = route?.otherwise ? route.limit!.remaining + 1 : 1;
  const at = Math.max(prior.said.get(from)!, wait);
  const relay = (events: Said, all: boolean) => {
    const next = new Map(events);
    spend(work, 2 * events.size);
    for (const [event, n] of events) {
      spend(work, says.get(event)?.length);
      const sums = new Map<string, number>();
      for (const s of says.get(event) ?? []) {
        if (s.owner !== owner) continue;
        let times = timesTaken(s.route, n);
        if (event === from) {
          // Notices go in line order and an ending goes last.
          const ending = !!route && Target.guards.ending(route.target);
          const below = !!route && s.route.line > route.line;
          const later =
            s.route !== route && !ending && (below || Target.guards.ending(s.route.target));
          if (!all && later) times = timesTaken(s.route, n - 1);
          else if (spentWith(s.route, route)) times = Math.max(times, 1);
        }
        sums.set(s.to, (sums.get(s.to) ?? 0) + times);
      }
      for (const [out, n] of sums) if (n) next.set(out, Math.max(n, next.get(out) ?? 0));
    }
    return next;
  };
  const turn = relay(new Map(prior.turn).set(from, Math.max(at, prior.turn.get(from)!)), true);
  // A reply can only come back once the whole turn has been heard.
  const said = notice ? relay(new Map(prior.said).set(from, at), false) : new Map(turn);
  said.set(to, notice ? Math.max(1, said.get(to) ?? 0) : (said.get(to) ?? 0) + 1);
  turn.set(to, Math.max(said.get(to)!, turn.get(to) ?? 0));
  return { said, turn };
}

function tracesFrom(
  work: Purse,
  first: Trace,
  hops: readonly Hop[],
  certain: Certain,
  followAnswers = false,
) {
  const reached = new Map<string, Trace[]>([[first.at, [first]]]);
  const pending = [first];
  const related: Range[] = [];
  for (const prior of pending) {
    spend(work, hops.length);
    for (const hop of hops) {
      if (
        hop.from !== prior.at ||
        (hop.question && !followAnswers) ||
        prior.ended.includes(hop.owner) ||
        // This branch waits until a script has said its last, and that script has not.
        hop.closed?.some((c) => c.always && prior.spared.includes(c.owner))
      )
        continue;
      related.push(hop.range);
      spend(
        work,
        10 + 2 * prior.ended.length + prior.spared.length + prior.via.length + prior.said.size,
      );
      const ended = [
        ...prior.ended,
        ...(hop.closed ?? []).filter((c) => c.always).map((c) => c.owner),
      ];
      if (hop.terminal) ended.push(hop.owner);
      const order = follow(work, certain, prior, hop);
      for (const [event, n] of order.said) {
        spend(work, 1 + (certain.ends.get(event)?.length ?? 0));
        for (const { owner, by } of certain.ends.get(event) ?? [])
          // Its own listener still takes the turn that hears this one.
          if (n - (event === hop.to ? 1 : 0) >= by) ended.push(owner);
      }
      const spared = hop.notice ? [...prior.spared, ...(hop.spares ? [hop.owner] : [])] : [];
      const seen = reached.get(hop.to) ?? [];
      // Two routes can meet here with different children still alive.
      // A prior visit covers this one only if it could take every remaining step.
      if (
        seen.some((t) => {
          spend(work, 1 + t.ended.length * ended.length + t.spared.length * spared.length);
          return (
            t.ended.every((id) => ended.includes(id)) &&
            covers(work, t.said, order.said) &&
            covers(work, t.turn, order.turn) &&
            t.spared.every((id) => spared.includes(id))
          );
        })
      )
        continue;
      const next = {
        at: hop.to,
        ended,
        ...order,
        spared,
        via: [...prior.via, hop.range],
        unverified: hop.opaque ? [...prior.unverified, hop.range] : prior.unverified,
      };
      seen.push(next);
      reached.set(hop.to, seen);
      pending.push(next);
    }
  }
  return { reached, related };
}

// A relay does not revive the step that reported an ending. Follow each
// closing event forward, even if it came from startup rather than an input.
function liveAnswers(work: Purse, hops: readonly Hop[], certain: Certain) {
  const answers = hops
    .filter((h) => h.answer)
    .map((hop) => ({ hop, needed: recipients(work, hop.to, hops) }));
  for (const end of hops) {
    spend(work);
    const closed = end.terminal
      ? [{ owner: end.owner, range: end.range }, ...(end.closed ?? [])]
      : end.closed;
    for (const { owner, range } of closed ?? []) {
      spend(work, answers.length);
      if (!answers.some((a) => a.needed.has(owner))) continue;
      const first = { ...start(end.to), ended: [owner], via: [range], unverified: [] };
      const { reached } = tracesFrom(work, first, hops, certain, true);
      for (const { hop, needed } of answers) {
        if (!needed.has(owner)) continue;
        spend(work, reached.get(hop.from)?.length);
        if (hop === end) return invalid(hop.range, [range]);
        const path = reached.get(hop.from)?.find((t) => !t.ended.includes(hop.owner));
        if (path) return invalid(hop.range, path.via);
      }
    }
  }
  return Result.void;
}

function outcomesOf(
  work: Purse,
  paths: Paths,
  hops: readonly Hop[],
  certain: Certain,
  flows: readonly Flow[],
  triggers: readonly Trigger[],
  own: string,
) {
  return Result.gen(function* () {
    const outcomes = new Map<string, readonly Outcome[]>();
    const { events, outputs } = paths.declaration;
    for (const [name, send] of paths.inputs) {
      const first: Trace = { ...start(input(own, name)), via: [], unverified: [], ended: [] };
      const { reached, related } = tracesFrom(work, first, hops, certain);
      const possible = Object.keys(events).flatMap((out) => {
        const trace = reached.get(event(own, out))?.[0];
        if (!trace) return [];
        const { via, unverified } = trace;
        return [{ via, unverified, event: out, final: Object.hasOwn(outputs, out) }];
      });
      outcomes.set(name, possible);
      if (name !== "fix") continue;
      // A continuing builder owes an ordinary push. An enclosing flow can
      // consume that push and declare its own final answer instead.
      const builder = Object.hasOwn(events, "pushed") || !Object.keys(outputs).length;
      const results = Object.keys(outputs).filter((out) => carriesCommit(work, events[out]!));
      const required = recipients(work, first.at, hops);
      const pushed = reached
        .get(event(own, "pushed"))
        ?.find((t) => t.ended.every((id) => !required.has(id)));
      const keeps =
        pushed &&
        fits(Schema.Struct({ notes: Schema.String }), send.schema, work) &&
        !Object.hasOwn(outputs, "pushed") &&
        carriesCommit(work, events.pushed!) &&
        !Object.hasOwn(outputs, "stuck");
      const route = builder
        ? keeps && pushed
        : possible.find((o) => o.final && results.includes(o.event));
      if (!route)
        return yield* Result.fail(
          fault("fix", "This fix cannot reach its promised result.", send.range, { related }),
        );
      // Each hop of this route can happen. Only one run that takes a whole route shows that the fix can.
      const owed = {
        owner: own,
        events: builder ? ["pushed"] : results,
        alive: builder ? required : new Set<string>(),
      };
      const stepsTo = (id: string, name: string) => recipients(work, input(id, name), hops);
      // Work that runs out here has shown nothing, and the answer below says just that.
      const shown = within(
        work,
        () => reaches(work, flows, triggers, required, stepsTo, owed),
        () => false,
      );
      if (!shown)
        return yield* Result.fail(
          fault(
            "fix",
            "The check could not show that this fix reaches its promised result.",
            send.range,
            {
              related: [...new Set(route.via)],
            },
          ),
        );
    }
    return outcomes;
  });
}

// A total whose proof is too long is not proved. The rest of the check has work of its own left.
function proved(work: Work, flows: readonly Flow[], triggers: readonly Trigger[], rounds: number) {
  const purse = { left: work.proof };
  const answer = within(
    purse,
    () => attains(purse, flows, triggers, rounds),
    () => false,
  );
  work.proof = Math.max(0, purse.left);
  return answer;
}

/** Recheck the selected calls with the actual bindings, saved counts and answer policy, on the work their file left. */
export const checkPaths = (paths: Paths, options: Options = {}) =>
  checkWithin(paths, options, { ...paths.rest });

/** Whether this script, or one it calls, has a line whose role nobody has filled yet. */
const hasOpen = once(
  (paths: Paths): boolean =>
    paths.open.length > 0 || paths.slots.some((slot) => !!slot.paths && hasOpen(slot.paths)),
);

/** The same, drawing on the work it is given. */
export function checkWithin(paths: Paths, options: Options, work: Work): ReturnType<typeof check> {
  // An open line can close a loop, stop one, or bring a fix to its result. What the other lines do alone would be a guess.
  if (hasOpen(paths))
    return Result.map(options.bindings ? filled(paths, options.bindings) : Result.void, () => ({
      worstCase: { _tag: "unknown" },
      outcomes: new Map(),
      caps: [],
    }));
  return within(
    work,
    () => check(paths, options, work),
    () => tooLarge(paths.range),
  );
}

function check(paths: Paths, options: Options, work: Work) {
  return Result.gen(function* () {
    const connections = [{ paths, ...options }, ...(options.existing ?? [])];
    spend(work, options.existing?.length ?? 0);
    const starts = startsOf(connections, options.alone);
    const counts = yield* savedCounts(work, connections, starts);
    const expanded = (counting: boolean) =>
      Result.gen(function* () {
        const hops: Hop[] = [];
        const caps: Allowance[] = [];
        const flows: Flow[] = [];
        const triggers: Trigger[] = [];
        const emissions: Emissions = new Map();
        const orders: Orders = new Map();
        const certain: Certain = { says: new Map(), ends: new Map() };
        for (const [index, connection] of connections.entries())
          yield* expand(
            work,
            connection,
            starts[index]!,
            hops,
            caps,
            emissions,
            orders,
            certain,
            counts,
            flows,
            triggers,
            counting,
          );
        return { hops, caps, flows, triggers, certain };
      });
    const { hops, caps, flows, triggers, certain } = yield* expanded(false);
    yield* liveAnswers(work, hops, certain);
    const whole = yield* limits(work, hops, caps);
    // An answer lets the work go on, so only the count may stop at a question.
    const counted = yield* expanded(true);
    const asked = yield* limits(work, counted.hops, counted.caps);
    // Neither limit is ever too low, so the smaller one is not either. One run that sends as often shows it is not too high.
    const rounds = Math.min(
      ...[whole, asked].map((t) => (t._tag === "known" ? t.rounds : Infinity)),
    );
    const worstCase =
      rounds < Infinity && proved(work, flows, triggers, rounds)
        ? { _tag: "known" as const, rounds }
        : { _tag: "unknown" as const };
    const outcomes = yield* outcomesOf(work, paths, hops, certain, flows, triggers, starts[0]!.key);
    return { worstCase, outcomes, caps };
  });
}

export function inspectPaths(script: Script, work: Work, options: Options = {}) {
  return Result.gen(function* () {
    for (const slot of script.slots) if (!sameChoice(slot)) return yield* invalid(slot.start.range);
    for (const role of script.roles) if (!sameChoice(role)) return yield* invalid(role.alias.range);
    const questions = yield* questionsOf(work, script);
    const read: Paths = { ...script, questions, rest: { ...work } };
    // Where its own steps fill every role that a line names, no start can add anything to the lines.
    const own = hasOpen(read) && !rolesNeeded(read).size;
    const paths = own ? yield* fill(work, read, () => undefined) : read;
    const checked = yield* checkWithin(paths, options, work);
    Object.assign(paths.rest, work);
    scripts.set(script.declaration, read);
    return { paths, questions: paths.questions, ...checked };
  });
}

const isRequirement = Line.isAnyOf(["requirement"]);
const isOutputs = Line.isAnyOf(["outputs"]);
/** The roles that a line of this very script names, in the order the script asks for them. */
export const linedRoles = ({ reading: { nodes } }: Pick<Paths, "reading">) => {
  const named = new Set(nodes.flatMap(actorsOf));
  return nodes.filter(isRequirement).flatMap(({ actor }) => (named.has(actor.text) ? [actor] : []));
};

/** What fills a called script's role: an earlier step of its caller, or else a role of the caller. */
function filledBy({ slots }: Pick<Paths, "slots">, slot: number, role: string) {
  const name = slots[slot]!.start.bindings?.find(({ field }) => field.text === role)?.value.text;
  const step = slots.slice(0, slot).findIndex(({ start }) => start.alias?.text === name);
  return name !== undefined && step >= 0 ? { step } : { role: name ?? role };
}

const needed = new WeakMap<Paths, ReadonlyMap<string, Range>>();
/** The roles this script's own caller has to fill for a line of it, or of a script it calls, each with the first such line. */
export function rolesNeeded(paths: Paths): ReadonlyMap<string, Range> {
  const known = needed.get(paths);
  if (known) return known;
  const roles = new Map<string, Range>();
  const need = (role: string, range: Range) => {
    if (!roles.has(role)) roles.set(role, range);
  };
  for (const [i, { paths: inner }] of paths.slots.entries())
    for (const [role, range] of inner ? rolesNeeded(inner) : []) {
      const by = filledBy(paths, i, role);
      if (by.role !== undefined) need(by.role, range);
    }
  const { nodes } = paths.reading;
  for (const { text } of linedRoles(paths))
    need(text, nodes.find((node) => actorsOf(node).includes(text))!.range);
  needed.set(paths, roles);
  return roles;
}

/** Why a start with these roles leaves a line without its process, if it does. */
function filled(paths: Paths, roles: { readonly has: (role: string) => boolean }) {
  for (const [role, range] of rolesNeeded(paths)) if (!roles.has(role)) return unsaid(role, range);
  return Result.void;
}

/**
 * A checked script's lines as one job runs them: read with the programs behind that job's roles, also in every script it calls. `programs` has the
 * program of each process the job was given. A line that does not fit its program is refused as the file's own check refuses one.
 */
export function linesWith(paths: Paths, programs: ReadonlyMap<string, Selection>) {
  const lacking = filled(paths, programs);
  if (Result.isFailure(lacking)) return Result.fail(lacking.failure);
  const work = { ...paths.rest };
  return within(
    work,
    () =>
      Result.map(
        fill(work, paths, (role) => programs.get(role)),
        (lines): Paths => {
          if (lines !== paths) Object.assign(lines.rest, work);
          return lines;
        },
      ),
    () => tooLarge(paths.range),
  );
}
function fill(
  work: Work,
  paths: Paths,
  programs: (role: string) => Selection | undefined,
): Result.Result<Paths, Fault> {
  return Result.gen(function* () {
    const { reading } = paths;
    const slots: Paths["slots"][number][] = [];
    for (const [i, slot] of paths.slots.entries()) {
      spend(work);
      const inner = (role: string) => {
        const by = filledBy(paths, i, role);
        return by.step === undefined ? programs(by.role) : slots[by.step];
      };
      slots.push(slot.paths ? { ...slot, paths: yield* fill(work, slot.paths, inner) } : slot);
    }
    const lined = new Set(linedRoles(paths).map(({ text }) => text));
    if (!lined.size && slots.every((slot, i) => slot.paths === paths.slots[i]!.paths)) return paths;
    const roles = reading.nodes.filter(isRequirement).flatMap(({ actor: alias }) => {
      const loaded = paths.roles.find((role) => role.alias.text === alias.text);
      const selected = lined.has(alias.text) ? programs(alias.text) : loaded;
      return selected ? [{ ...selected, alias }] : [];
    });
    const outputs = reading.nodes.filter(isOutputs).flatMap(({ items }) => items);
    // Every role here has its program, so no line stays open.
    const {
      inputs,
      routes,
      open,
      lines: halves,
    } = yield* linesFor(reading, slots, outputs, roles, [], work);
    const script = { ...paths, slots, roles, inputs, routes, open, lines: halves };
    const questions = yield* questionsOf(work, script);
    const lines: Paths = { ...script, questions, rest: { ...paths.rest } };
    files.set(lines, files.get(paths) ?? paths);
    return lines;
  });
}
