import type { Process, Program } from "@kalfa/program";
import { Result, Schema, SchemaAST } from "effect";

import { Target, type Range, type SourceHandle, type Start, type Text } from "../Syntax.ts";
import { limits, samePublishers, type Allowance, type Hop } from "./cycles.ts";
import { fault } from "./location.ts";
import {
  conflict,
  fits,
  invalid,
  overlap,
  routesFor,
  unreachable,
  type Route,
  type Send,
} from "./routes.ts";

interface Selection {
  readonly version: string;
  readonly registration: string;
  readonly declaration: Program.Declaration;
  readonly paths?: Paths;
}
interface Script {
  readonly handle: SourceHandle;
  readonly declaration: Program.Declaration;
  readonly slots: readonly (Selection & { readonly start: Start })[];
  readonly roles: readonly (Selection & { readonly alias: Text })[];
  readonly inputs: ReadonlyMap<string, Send>;
  readonly routes: readonly Route[];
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
}
interface Connection {
  readonly paths: Paths;
  readonly bindings?: ReadonlyMap<string, typeof Process.Id.Type>;
  readonly counts?: readonly {
    readonly path: Path;
    readonly line: number;
    readonly remaining: number;
  }[];
  readonly canAnswer?: (question: Question) => boolean;
}
interface Options extends Omit<Connection, "paths"> {
  readonly existing?: readonly Connection[];
}

// A derived declaration must travel with the checked file that produced it.
// Losing that evidence must never turn a script into an opaque native handler.
const scripts = new WeakMap<Program.Declaration, Paths>();
function sameChoice({ declaration, registration, version, paths }: Selection) {
  return (
    scripts.get(declaration) === paths &&
    (!paths ||
      (paths.declaration === declaration &&
        paths.handle.path === registration &&
        paths.handle.revision === version))
  );
}

function questionsOf(script: Script) {
  return Result.gen(function* () {
    const questions: Question[] = [];
    const expose = (
      slot: number,
      inputs: readonly string[],
      q: Omit<Question, "publicInputs" | "emitted">,
      siblings: readonly Route[],
    ) =>
      Result.gen(function* () {
        const [first, ...rest] = [...script.inputs]
          .filter(([, send]) => send.slot === slot && inputs.includes(send.input))
          .map(([name]) => name);
        if (!first)
          return yield* Result.fail(
            fault("question", "Expose the input that takes this answer.", q.range, {
              related: script.slots[slot] ? [script.slots[slot].start.range] : [],
            }),
          );
        const ending = siblings.find((r) => Target.guards.ending(r.target));
        if (ending && q.path.length) return yield* invalid(ending.target.range, [q.range]);
        const emitted = siblings.flatMap((r) =>
          Target.guards.event(r.target) ? [r.target.event.text] : [],
        );
        questions.push({ ...q, publicInputs: [first, ...rest], emitted });
      });
    for (const route of script.routes) {
      const { answer, line, otherwise, target } = route;
      if (!answer || unreachable(route)) continue;
      yield* expose(
        answer.slot,
        [answer.input],
        { path: [], line, otherwise, answer, range: target.range },
        script.routes.filter(
          (r) => r.source === route.source && r.event === route.event && overlap(r, route),
        ),
      );
    }
    for (const [slot, child] of script.slots.entries()) {
      for (const q of child.paths?.questions ?? []) {
        yield* expose(
          slot,
          q.publicInputs,
          { ...q, path: [slot, ...q.path] },
          script.routes.filter(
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
function firstEnding(endings: readonly Route[], fresh: boolean) {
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

function endingsOf(routes: readonly Route[]) {
  const endings = new Map<string, Map<string, Route[]>>();
  for (const route of routes) {
    if (!Target.guards.ending(route.target)) continue;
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
  trigger: string,
  endings: Endings,
  surviving: Surviving,
  except?: string,
  restart?: Restart,
) {
  let latest = Infinity;
  for (const [key, group] of endings.get(trigger) ?? []) {
    if (key === except) continue;
    const fresh = firstEnding(group, true);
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
    const now = firstEnding(group, restart?.key === key);
    let end = prefilled ? Math.max(now, fresh) : now;
    if (times && fresh) {
      const clock = endings.get(key);
      // The first match can rearm the clock's primary ending. Then
      // only a refill before that match is possible.
      end =
        firstEnding(clock?.get(trigger) ?? [], true) === 0
          ? Math.max(end, fresh)
          : end + fresh * times;
    }
    latest = Math.min(latest, end);
  }
  return latest;
}

function survivingRefills(routes: readonly Route[], endings: Endings, available: Surviving) {
  const limits = new Map<string, number>();
  for (const route of routes) {
    const refill = route.limit?.refill;
    if (refill) limits.set(keyOf(refill), available.get(keyOf(refill)) ?? Infinity);
  }
  const total = propagate(limits, endings);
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
    const turns = total.get(key)!;
    const before =
      !fresh || turns === Infinity ? total : propagate(new Map(total).set(key, turns - 1), endings);
    const restart = fresh ? { key, before, total } : undefined;
    const counts = propagate(new Map(total).set(key, 0), endings, restart);
    const result = { counts, restart };
    cache.set(key, result);
    return result;
  };
  return { total, interval };
}

function propagate(limits: Surviving, endings: Endings, restart?: Restart) {
  const surviving = new Map<string, number>();
  const bound = (key: string) => latestEnding(key, endings, surviving, undefined, restart);
  // A cycle of spent clocks cannot start itself. Add each clock once,
  // when a first surviving turn becomes possible.
  let changed = true;
  while (changed) {
    changed = false;
    for (const [key, limit] of limits) {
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

const singleUse = (route: Route) =>
  route.event === "ended" || Schema.resolveAnnotations(route.schema)?.final === true;

// Only counters with the same refill have to start over together.
function lifetime(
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
    const latest = latestEnding(trigger, endings, counts, own, restart);
    const end = Math.min(latest, firstEnding(shared, fresh));
    if (start > end || start >= available) continue;
    if (start < end) return "live";
    status = "last";
  }
  return status;
}

// A matching line can fire once per occurrence, including the one
// that ends this owner. A final source event itself can occur only once.
function occurrencesOf(route: Route, endings: Endings, surviving: Surviving, source: number) {
  const trigger = keyOf(route);
  const end = latestEnding(trigger, endings, surviving);
  let live = Math.min(source, end);
  let total = Math.min(source, end + 1);
  const key = refillKey(route);
  const refills = surviving.get(key);
  const shared = endings.get(trigger)?.get(key);
  if (route.limit && !route.otherwise && refills && key !== trigger && shared) {
    // An ending reset with the retry can only fire in the last interval.
    // Each earlier interval contributes at most its surviving selections.
    const saved = Math.min(route.limit.remaining, firstEnding(shared, false));
    const fresh = firstEnding(shared, true);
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

function answerCount(answers: Answers) {
  let count = 0;
  for (const turns of answers.values()) count += Math.max(...turns.values());
  return count;
}

function finalAnswer(id: string, name: string, final: boolean, emission?: Emission) {
  if (final) return { producer: id, turns: new Map([[event(id, name), 1]]) };
  // Keep a winning turn only when its producer accounts for the whole event.
  if (emission?.answers.size === 1 && emission.total === answerCount(emission.answers)) {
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
interface Contribution extends Emission {
  readonly live: number;
  readonly from: string;
  readonly range: Range;
}

function summarize(owner: string, lines: readonly Contribution[]): Emission {
  const before = new Map<string, Prefix>();
  const answers: Answers = new Map();
  let ordinary = 0;
  for (const line of lines) {
    ordinary += line.live - answerCount(line.answers);
    for (const [producer, turns] of line.answers)
      for (const [turn, count] of turns) addAnswer(answers, producer, turn, count);
    if (line.total > line.live) addAnswer(answers, owner, line.from, line.total - line.live);
    for (const [key, prefix] of line.before) before.set(key, prefix);
  }
  const total = ordinary + answerCount(answers);
  for (const [key, prefix] of before) {
    let count = 0;
    for (const line of lines) count += line.before.get(key)?.count ?? line.total;
    before.set(key, { count: Math.min(total, count), range: prefix.range });
  }
  const terminal = lines.find((line) => line.total > line.live);
  if (terminal) {
    const live = total - Math.max(...answers.get(owner)!.values());
    before.set(owner, { count: live, range: terminal.range });
  }
  const first = lines[0]?.publishers;
  const publishers =
    first && lines.every((line) => samePublishers(first, line.publishers))
      ? [...first, owner]
      : undefined;
  return { total, before, answers, publishers };
}

const borrowed = (connection: Connection, index: number, role: string) => {
  const id = connection.bindings?.get(role);
  return id ? "process/" + id : root(index) + "/role/" + role;
};

type Saved = Map<string, Map<number, number>>;

// Resolve every supplied path before expanding any listener. A missing fact
// is not a fresh allowance if another listener knows the saved counter.
function savedCounts(connections: readonly Connection[]) {
  const saved: Saved = new Map();
  for (const [index, connection] of connections.entries()) {
    for (const { path, line, remaining } of connection.counts ?? []) {
      let paths: Paths | undefined = connection.paths;
      let owner = root(index);
      for (const slot of path) {
        if (!paths) break;
        const role: Paths["roles"][number] | undefined = paths.roles[slot - paths.slots.length];
        owner = role ? borrowed(connection, index, role.alias.text) : owner + "/" + slot;
        paths = (role ?? paths.slots[slot])?.paths;
      }
      const route = paths?.routes.find((r) => r.limit && r.line === line);
      if (!route) continue;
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
  routes: readonly Route[],
  ids: readonly string[],
  saved: ReadonlyMap<number, number> | undefined,
  emissions: Emissions,
) {
  const slot = (i: number) => ids.indexOf(ids[i]!);
  const bound = routes.map((r) => {
    const refill = r.limit?.refill;
    const limit = r.limit && {
      ...r.limit,
      remaining: saved?.get(r.line) ?? r.limit.count,
      ...(refill ? { refill: { ...refill, source: slot(refill.source) } } : {}),
    };
    return { ...r, source: slot(r.source), ...(limit ? { limit } : {}) };
  });
  const endings = endingsOf(bound);
  const available = new Map<string, number>();
  const supply = (trigger: Pick<Route, "source" | "event">, final: boolean) => {
    const n = emissions.get(ids[trigger.source]!)?.get(trigger.event)?.total ?? Infinity;
    available.set(keyOf(trigger), final ? Math.min(1, n) : n);
  };
  for (const r of bound) {
    supply(r, singleUse(r));
    if (r.limit?.refill) supply(r.limit.refill, r.limit.refill.final);
  }
  const surviving = survivingRefills(bound, endings, available);
  return bound.flatMap((route) => {
    const source = available.get(keyOf(route))!;
    const status = lifetime(route, endings, surviving, source);
    if (!status) return [];
    const refills = surviving.total.get(refillKey(route)) ?? 0;
    const occurrences = occurrencesOf(route, endings, surviving.total, source);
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
    for (const [owner, prefix] of sourceEvent?.before ?? []) {
      const count = selected(Math.min(prefix.count, occurrences.total));
      if (count < maximum) before.set(owner, { ...prefix, count });
    }
    const answers: Answers = new Map();
    if (sourceEvent) {
      const ordinary = sourceEvent.total - answerCount(sourceEvent.answers);
      for (const [producer, turns] of sourceEvent.answers) {
        for (const [turn, count] of turns) {
          const keep =
            Math.min(live, selected(ordinary + count)) - Math.min(live, selected(ordinary));
          if (keep > 0) addAnswer(answers, producer, turn, keep);
        }
      }
      // A local cap can cover less than the combined answers of independent
      // producers. That shared allowance is not owed to any one of them.
      if (answerCount(answers) > live) answers.clear();
    } else if (singleUse(route)) {
      addAnswer(answers, producer, event(producer, route.event), live);
    }
    const finalSource = finalAnswer(producer, route.event, singleUse(route), sourceEvent);
    const publishers = !sourceEvent || singleUse(route) ? [producer] : sourceEvent.publishers;
    const refill = limit?.refill;
    const clock = refill ? ids[refill.source]! : "";
    const clockEvent = refill && emissions.get(clock)?.get(refill.event);
    const finalClock = refill && finalAnswer(clock, refill.event, refill.final, clockEvent);
    const clockIndex = finalClock && publishers ? publishers.indexOf(finalClock.producer) : -1;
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
        ? occurrencesOf(route, endings, surviving.interval(refillKey(route), false).counts, source)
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
        mixedClock: !finalClock && !!clockEvent?.answers.size,
        mixedSource:
          !finalSource &&
          (!!sourceEvent?.answers.size || !publishers || (clockIndex >= 0 && !retiresSource)),
        retiresSource,
        publishers,
      },
    ];
  });
}

function expand(
  connection: Connection,
  index: number,
  hops: Hop[],
  caps: Allowance[],
  emissions: Emissions,
  counts: Saved,
) {
  const { canAnswer } = connection;
  let clash: ReturnType<typeof invalid> | undefined;
  const delegated = connection.paths.questions.filter((q) => canAnswer?.(q));
  const visit = (paths: Paths, path: Path, key: string, parent?: string) => {
    // A borrowed script owns one set of counters across all listeners.
    // Each owned start already has a distinct key under its parent.
    if (emissions.has(key)) return;
    const emitted = new Map<string, Emission>();
    const contributions = new Map<string, Contribution[]>();
    emissions.set(key, emitted);
    const ids: string[] = [];
    const question = (route: Route) =>
      !!route.answer &&
      !delegated.some(
        (q) =>
          q.line === route.line &&
          q.otherwise === route.otherwise &&
          q.path.join("/") === path.join("/"),
      );
    const add = (child: Selection, id: string, range: Range, owner?: string) => {
      ids.push(id);
      if (child.paths) visit(child.paths, [...path, ids.length - 1], id, owner);
      else
        for (const name of Object.keys(child.declaration.inputs)) {
          for (const [out, schema] of Object.entries(child.declaration.events)) {
            hops.push({
              owner: id,
              from: input(id, name),
              to: event(id, out),
              range,
              opaque: true,
              terminal: Schema.resolveAnnotations(schema)?.final === true,
            });
          }
        }
    };
    for (const [i, child] of paths.slots.entries())
      add(child, key + "/" + i, child.start.range, key);
    for (const child of paths.roles) {
      const role = child.alias.text;
      const key = borrowed(connection, index, role);
      const slot = ids.length;
      if (
        paths.routes.some(
          (r) => r.source === slot || r.send?.slot === slot || r.limit?.refill?.source === slot,
        )
      )
        add(child, key, child.alias.range);
      else ids.push(key);
    }
    for (const [name, send] of paths.inputs)
      hops.push({
        owner: key,
        from: input(key, name),
        to: input(ids[send.slot]!, send.input),
        range: send.range,
      });
    const origin = (source: number, name: string) => event(ids[source]!, name);
    const saved = counts.get(key);
    const active = activeRoutes(paths.routes, ids, saved, emissions);
    const seen: Route[] = [];
    for (const {
      route: r,
      last,
      maximum,
      answers,
      live,
      before,
      refills,
      occurrences,
      savedOccurrences,
      finalSource,
      finalClock,
      mixedClock,
      mixedSource,
      retiresSource,
      publishers,
    } of active) {
      const earlier = conflict(seen, r);
      if (earlier) clash ??= invalid(r.target.range, [earlier.target.range]);
      seen.push(r);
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
        lines.push({ from, live, total: maximum, range, before, answers, publishers });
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
          ...(finalSource ? { finalSource: finalSource.producer } : {}),
          ...(finalSource && !singleUse(r) ? { forwarded: finalSource.turns } : {}),
          ...(finalClock ? { finalClock: finalClock.producer } : {}),
          ...(finalClock && !refill?.final ? { forwardedRefill: finalClock.turns } : {}),
          ...(mixedClock ? { mixedClock } : {}),
          ...(mixedSource ? { mixedSource } : {}),
          ...(retiresSource ? { retiresSource } : {}),
          finalRefill: refill?.final ?? false,
          ...(Number.isFinite(occurrences.total) ? { occurrences: occurrences.total } : {}),
          ...(occurrences.total > occurrences.live ? { terminalOwner: key } : {}),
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
      if (r.send && last) continue;
      hops.push({
        owner: key,
        from,
        to: destination,
        range: target.range,
        question: question(r),
        answer: !!answer,
        finite: Number.isFinite(maximum),
        terminal: last,
        // Forwarded events keep the live prefix until the caller selects
        // its branch. At an input, even one stranded question is invalid.
        closed: to
          ? [...before].map(([owner, prefix]) => ({
              owner,
              range: prefix.range,
              always: prefix.count === 0,
            }))
          : [],
        ...(Target.guards.ending(target)
          ? {
              ending: {
                final: singleUse(r),
                fixed: !limit,
                ...(finalSource ? { finalSource } : {}),
              },
            }
          : {}),
        ...(allowance ? { allowance } : {}),
      });
    }
    for (const name of Object.keys(paths.declaration.events))
      emitted.set(name, summarize(key, contributions.get(name) ?? []));
  };
  visit(connection.paths, [], root(index));
  return clash ?? Result.void;
}

interface Outcome {
  readonly event: string;
  readonly final: boolean;
  readonly via: readonly Range[];
  readonly unverified: readonly Range[];
}

function carriesCommit(schema: Program.Declaration["events"][string]) {
  return routesFor(schema)?.every((fields) => {
    const commit = fields.get("commit");
    return (
      commit &&
      !SchemaAST.isOptional(commit.ast) &&
      SchemaAST.isString(SchemaAST.toType(commit.ast))
    );
  });
}

interface Trace {
  readonly at: string;
  readonly ended: readonly string[];
  readonly via: readonly Range[];
  readonly unverified: readonly Range[];
}

// A public input forwards through one slot per level until a native step
// receives it. Every step on this chain must still be able to take the input.
function recipients(at: string, hops: readonly Hop[]) {
  const owners = new Set<string>();
  for (;;) {
    const next = hops.find((h) => h.from === at);
    if (!next) break;
    owners.add(next.owner);
    if (next.opaque) break;
    at = next.to;
  }
  return owners;
}

function tracesFrom(first: Trace, hops: readonly Hop[], followAnswers = false) {
  const reached = new Map<string, Trace[]>([[first.at, [first]]]);
  const pending = [first];
  const related: Range[] = [];
  for (const prior of pending) {
    for (const hop of hops) {
      if (
        hop.from !== prior.at ||
        (hop.question && !followAnswers) ||
        prior.ended.includes(hop.owner)
      )
        continue;
      related.push(hop.range);
      const ended = [
        ...prior.ended,
        ...(hop.closed ?? []).filter((c) => c.always).map((c) => c.owner),
      ];
      if (hop.terminal) ended.push(hop.owner);
      const seen = reached.get(hop.to) ?? [];
      // Two routes can meet here with different children still alive.
      // A prior visit covers this one only if it could take every remaining step.
      if (seen.some((t) => t.ended.every((id) => ended.includes(id)))) continue;
      const next = {
        at: hop.to,
        ended,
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
function liveAnswers(hops: readonly Hop[]) {
  const answers = hops
    .filter((h) => h.answer)
    .map((hop) => ({ hop, needed: recipients(hop.to, hops) }));
  for (const end of hops) {
    const closed = end.terminal
      ? [{ owner: end.owner, range: end.range }, ...(end.closed ?? [])]
      : end.closed;
    for (const { owner, range } of closed ?? []) {
      if (!answers.some((a) => a.needed.has(owner))) continue;
      const first = { at: end.to, ended: [owner], via: [range], unverified: [] };
      const { reached } = tracesFrom(first, hops, true);
      for (const { hop, needed } of answers) {
        if (!needed.has(owner)) continue;
        if (hop === end) return invalid(hop.range, [range]);
        const path = reached.get(hop.from)?.find((t) => !t.ended.includes(hop.owner));
        if (path) return invalid(hop.range, path.via);
      }
    }
  }
  return Result.void;
}

function outcomesOf(paths: Paths, hops: readonly Hop[]) {
  return Result.gen(function* () {
    const outcomes = new Map<string, readonly Outcome[]>();
    const { events, outputs } = paths.declaration;
    for (const [name, send] of paths.inputs) {
      const first: Trace = { at: input(root(0), name), via: [], unverified: [], ended: [] };
      const { reached, related } = tracesFrom(first, hops);
      const possible = Object.keys(events).flatMap((out) => {
        const trace = reached.get(event(root(0), out))?.[0];
        if (!trace) return [];
        const { via, unverified } = trace;
        return [{ via, unverified, event: out, final: Object.hasOwn(outputs, out) }];
      });
      outcomes.set(name, possible);
      if (name !== "fix") continue;
      // A continuing builder owes an ordinary push. An enclosing flow can
      // consume that push and declare its own final answer instead.
      const builder = Object.hasOwn(events, "pushed") || !Object.keys(outputs).length;
      const results = Object.keys(outputs).filter((out) => carriesCommit(events[out]!));
      const required = recipients(first.at, hops);
      const success = builder
        ? fits(Schema.Struct({ notes: Schema.String }), send.schema) &&
          !Object.hasOwn(outputs, "pushed") &&
          reached
            .get(event(root(0), "pushed"))
            ?.some((t) => t.ended.every((id) => !required.has(id))) &&
          carriesCommit(events.pushed!) &&
          !Object.hasOwn(outputs, "stuck")
        : possible.some((o) => o.final && results.includes(o.event));
      if (!success)
        return yield* Result.fail(
          fault("fix", "This fix cannot reach its promised result.", send.range, { related }),
        );
    }
    return outcomes;
  });
}

/** Recheck the selected calls with the actual bindings, saved counts and answer policy. */
export function checkPaths(paths: Paths, options: Options = {}) {
  return Result.gen(function* () {
    const hops: Hop[] = [];
    const caps: Allowance[] = [];
    const emissions: Emissions = new Map();
    const connections = [{ paths, ...options }, ...(options.existing ?? [])];
    const counts = yield* savedCounts(connections);
    for (const [index, connection] of connections.entries())
      yield* expand(connection, index, hops, caps, emissions, counts);
    yield* liveAnswers(hops);
    const publications = new Map<string, readonly string[]>();
    for (const [owner, events] of emissions)
      for (const [name, { publishers }] of events)
        if (publishers) publications.set(event(owner, name), publishers);
    const worstCase = yield* limits(hops, caps, publications);
    const outcomes = yield* outcomesOf(paths, hops);
    return { worstCase, outcomes, caps };
  });
}

export function inspectPaths(script: Script) {
  return Result.gen(function* () {
    for (const slot of script.slots) if (!sameChoice(slot)) return yield* invalid(slot.start.range);
    for (const role of script.roles) if (!sameChoice(role)) return yield* invalid(role.alias.range);
    const questions = yield* questionsOf(script);
    const paths = { ...script, questions };
    const checked = yield* checkPaths(paths);
    scripts.set(script.declaration, paths);
    return { paths, questions, ...checked };
  });
}
