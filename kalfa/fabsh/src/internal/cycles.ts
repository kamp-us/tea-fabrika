import { Graph, Option, Result } from "effect";

import type { Range } from "../Syntax.ts";
import { fault } from "./location.ts";

interface Occurrences {
  readonly live: number;
  readonly total: number;
}

export interface Allowance {
  readonly path: readonly number[];
  readonly line: number;
  readonly range: Range;
  readonly source: string;
  readonly refill?: string;
  readonly owner: string;
  readonly parent?: string;
  readonly producer: string;
  readonly finalSource?: string;
  readonly forwarded?: ReadonlyMap<string, number>;
  readonly finalClock?: string;
  readonly survivingRefills?: number;
  readonly finalRefill: boolean;
  readonly occurrences?: number;
  readonly terminalOwner?: string;
  readonly savedOccurrences?: Occurrences;
  readonly count: number;
  readonly remaining: number;
  readonly automatic: boolean;
  readonly stops: boolean;
}
export interface Hop {
  readonly owner: string;
  readonly from: string;
  readonly to: string;
  readonly range: Range;
  readonly allowance?: Allowance;
  readonly opaque?: boolean;
  readonly question?: boolean;
  readonly answer?: boolean;
  readonly finite?: boolean;
  readonly terminal?: boolean;
  readonly closed?: readonly {
    readonly owner: string;
    readonly range: Range;
    readonly always: boolean;
  }[];
  readonly ending?: { readonly producer: string; readonly final: boolean; readonly fixed: boolean };
}

// Count primary sends up to the next question or ending. A refill resets
// the counter before dispatch, even if that occurrence itself opens a question.
function finiteAllowances(caps: readonly Allowance[], edges: readonly Hop[]) {
  const totals = new Map<Allowance, number>();
  const bounds = new Map<string, number>();
  for (;;) {
    let changed = false;
    for (const cap of caps) {
      const times =
        cap.refill === undefined
          ? 0
          : Math.min(
              cap.survivingRefills ?? Infinity,
              cap.finalRefill ? 1 : Infinity,
              bounds.get(cap.refill) ?? Infinity,
            );
      // A self-refill restores the cap before each selection, even at
      // saved zero. Each such turn spends one unit and discards the rest.
      const occurrences = cap.occurrences ?? Infinity;
      const total =
        cap.source === cap.refill
          ? occurrences
          : Math.min(occurrences, cap.remaining + times * cap.count);
      if (total === Infinity) continue;
      const prior = totals.get(cap);
      if (prior !== undefined && prior <= total) continue;
      changed = true;
      totals.set(cap, total);
      // A second route out of this occurrence could keep the refiller alive.
      if (
        cap.stops &&
        !edges.some((e) => e.from === cap.source && e.allowance !== cap && !e.terminal)
      ) {
        bounds.set(cap.source, Math.min(total, bounds.get(cap.source) ?? Infinity));
      }
    }
    if (!changed) return totals;
  }
}

function graphOf(edges: readonly Hop[]) {
  const nodes = new Map<string, Graph.NodeIndex>();
  const hops = new Map<Graph.EdgeIndex, Hop>();
  const graph = Graph.directed<string, Hop>((g) => {
    const node = (key: string) => {
      const prior = nodes.get(key);
      if (prior !== undefined) return prior;
      const index = Graph.addNode(g, key);
      nodes.set(key, index);
      return index;
    };
    for (const hop of edges) hops.set(Graph.addEdge(g, node(hop.from), node(hop.to), hop), hop);
  });
  return { graph, nodes, hops };
}

// One cyclic group may refill another by a side send. Follow the entire
// fan-out from all groups before cutting a cap that needs outside help.
function repeatable(edges: readonly Hop[], graph: ReturnType<typeof graphOf>) {
  const cyclic = new Set(
    Graph.stronglyConnectedComponents(graph.graph)
      .filter((c) => c.length > 1)
      .flat(),
  );
  const live = new Set<string>();
  for (const [name, index] of graph.nodes) if (cyclic.has(index)) live.add(name);
  for (const e of edges) if (e.from === e.to) live.add(e.from);
  for (const name of live) for (const e of edges) if (e.from === name) live.add(e.to);
  return live;
}

export function limits(hops: readonly Hop[], caps: readonly Allowance[]) {
  const automatic = hops.filter((h) => !h.question && !h.terminal);
  const totals = finiteAllowances(caps, automatic);
  let edges = automatic.filter((h) => !h.finite && (!h.allowance || !totals.has(h.allowance)));
  for (;;) {
    const graph = graphOf(edges);
    const cycle = Graph.findCycle(graph.graph);
    if (Option.isNone(cycle)) break;
    const live = repeatable(edges, graph);
    const kept = edges.filter((e) => !e.allowance || live.has(e.allowance.refill!));
    if (kept.length === edges.length) {
      const [range, ...related] = cycle.value.edges.map((i) => graph.hops.get(i)!.range);
      return Result.fail(
        fault("cycle", "An automatic loop can run without a limit.", range!, { related }),
      );
    }
    edges = kept;
  }
  const rounds = roundCount(caps, totals, hops);
  return Result.succeed(
    Number.isSafeInteger(rounds)
      ? { _tag: "known" as const, rounds }
      : { _tag: "unknown" as const },
  );
}

function getOrAdd<K, V>(map: Map<K, V>, key: K, make: () => V) {
  const value = map.get(key) ?? make();
  map.set(key, value);
  return value;
}

const sendCount = () => ({ live: 0n, last: new Map<string, bigint>() });
const finalCount = () => ({ ...sendCount(), endsOwner: false });
const ownerCount = () => ({
  ...sendCount(),
  finals: new Map<string, Map<string, ReturnType<typeof finalCount>>>(),
});

function lastSend(total: number, occurrences: Occurrences) {
  return total > occurrences.live && total === occurrences.total ? 1 : 0;
}

function addSends(sends: ReturnType<typeof sendCount>, event: string, live: number, last: number) {
  sends.live += BigInt(live);
  if (last) sends.last.set(event, (sends.last.get(event) ?? 0n) + BigInt(last));
}

// Take one answer per final source. A last turn either adds an ordinary
// occurrence or replaces the live contribution of the child that ends us.
function ownerRounds(owner: ReturnType<typeof ownerCount>) {
  const alternatives = (last?: string) => {
    let live = 0n;
    let gain = 0n;
    for (const events of owner.finals.values()) {
      let best = 0n;
      let end = 0n;
      for (const turn of events.values()) {
        if (turn.endsOwner) {
          if (turn.live > end) end = turn.live;
        } else {
          const sends = turn.live + (last ? (turn.last.get(last) ?? 0n) : 0n);
          if (sends > best) best = sends;
        }
      }
      live += best;
      if (end - best > gain) gain = end - best;
    }
    return last ? live + (owner.last.get(last) ?? 0n) : live + gain;
  };
  const last = new Set(owner.last.keys());
  for (const events of owner.finals.values())
    for (const turn of events.values()) for (const event of turn.last.keys()) last.add(event);
  let most = alternatives();
  for (const event of last) {
    const score = alternatives(event);
    if (score > most) most = score;
  }
  return owner.live + most;
}

const turnFor = (owner: ReturnType<typeof ownerCount>, source: string, event: string) =>
  getOrAdd(
    getOrAdd(owner.finals, source, () => new Map()),
    event,
    finalCount,
  );

type Refill = Hop & { readonly clock: string };
type Spend = Pick<Allowance, "owner" | "source" | "producer" | "range"> & {
  readonly last: boolean;
  readonly after?: string;
  readonly before?: string;
};

// A final-to-final refill can be lost at the cost of its send. Lifetime
// and listener constraints can rule out a whole interval or several sends.
type Order = Hop & { readonly required?: true };

function roundCount(
  caps: readonly Allowance[],
  totals: ReadonlyMap<Allowance, number>,
  hops: readonly Hop[],
) {
  const owners = new Map<string, ReturnType<typeof ownerCount>>();
  const refills: Refill[] = [];
  const spends: Spend[] = [];
  const ending = hops.filter((hop) => hop.ending);
  const listeners = new Map<string, Set<string>>();
  for (const cap of caps) {
    if (!cap.automatic) continue;
    for (const source of [cap.finalSource, cap.finalClock])
      if (source) getOrAdd(listeners, source, () => new Set()).add(cap.owner);
  }
  for (const hop of ending)
    if (hop.ending?.final) getOrAdd(listeners, hop.ending.producer, () => new Set()).add(hop.owner);
  for (const cap of caps) {
    if (!cap.automatic) continue;
    const total = totals.get(cap) ?? Infinity;
    if (!Number.isSafeInteger(total)) return Infinity;
    const owner = getOrAdd(owners, cap.owner, ownerCount);
    const final = (source: string, event: string) => turnFor(owner, source, event);
    const last = cap.terminalOwner && total > 0 && total === cap.occurrences ? 1 : 0;
    const spend = (live: number, last: number, interval: Pick<Spend, "after" | "before"> = {}) => {
      const { owner, source, producer, range } = cap;
      const turn = { owner, source, producer, range, ...interval };
      if (live > 0) spends.push({ ...turn, last: false });
      if (last > 0) spends.push({ ...turn, last: true });
    };
    if (last && listeners.has(cap.owner)) {
      // The send and the outward answer are selected together. Credit the
      // send to that answer when the observing owner owns this child.
      const callers = listeners.get(cap.owner)!;
      const answers = ending.filter((hop) => hop.owner === cap.owner && hop.from === cap.source);
      const answer = answers[0];
      if (
        !cap.parent ||
        callers.size !== 1 ||
        !callers.has(cap.parent) ||
        cap.finalSource ||
        (cap.refill && cap.refill !== cap.source) ||
        answers.length !== 1 ||
        !answer?.ending?.fixed
      )
        return Infinity;
      const parent = getOrAdd(owners, cap.parent, ownerCount);
      const turn = turnFor(parent, cap.owner, answer.to);
      turn.live += 1n;
      turn.endsOwner ||= ending.some(
        (hop) => hop.owner === cap.parent && hop.from === answer.to && hop.ending?.fixed,
      );
      if (turn.endsOwner && listeners.has(cap.parent)) return Infinity;
      addSends(owner, cap.source, total - 1, 0);
      spend(total - 1, 0);
      continue;
    }
    if (cap.finalSource) {
      if (!total) continue;
      if (cap.finalClock && cap.refill && cap.refill !== cap.source && !cap.remaining) {
        // A rival answer cannot restore this cap. For independent clocks,
        // prove below that their chosen ticks can come before these sends.
        if (cap.finalSource === cap.finalClock) continue;
        final(cap.finalClock, cap.refill);
        refills.push({
          owner: cap.owner,
          from: cap.refill,
          to: cap.source,
          range: cap.range,
          clock: cap.finalClock,
        });
      }
      for (const [event, available] of cap.forwarded ?? [[cap.source, total] as const]) {
        const turn = final(cap.finalSource, event);
        turn.live += BigInt(Math.min(total, available));
        turn.endsOwner ||= last === 1 && available >= total;
      }
    } else if (cap.finalClock && cap.refill && cap.savedOccurrences) {
      const saved = Math.min(cap.remaining, cap.savedOccurrences.total);
      const savedLast = lastSend(saved, cap.savedOccurrences);
      addSends(owner, cap.source, saved - savedLast, savedLast);
      const moreLive = total - last - saved + savedLast;
      const moreLast = last - savedLast;
      // The saved prefix can be combined with a second interval only if
      // it is spent before the reset and its own producer survives it.
      if (cap.finalClock !== cap.producer && (moreLive || moreLast)) {
        spend(saved - savedLast, 0, { before: cap.refill });
        spend(0, savedLast);
        addSends(final(cap.finalClock, cap.refill), cap.source, moreLive, moreLast);
        spend(moreLive, moreLast, { after: cap.refill });
      } else spend(saved - savedLast, savedLast);
    } else {
      addSends(owner, cap.source, total - last, last);
      spend(total - last, last);
    }
  }
  const missed = incompatibleTurns(owners, ending, refills, spends);
  if (!Number.isSafeInteger(missed)) return Infinity;
  let rounds = 0n;
  for (const owner of owners.values()) rounds += ownerRounds(owner);
  return Number(rounds - BigInt(missed));
}

interface Use {
  readonly event: string;
  readonly node: string;
  readonly owner: string;
  readonly last: boolean;
  readonly producer?: string;
  readonly after?: string;
}

function incompatibleTurns(
  owners: ReadonlyMap<string, ReturnType<typeof ownerCount>>,
  endings: readonly Hop[],
  refills: readonly Refill[],
  spends: readonly Spend[],
) {
  const uses: Use[] = [];
  const choices = new Map<string, { events: Set<string>; listeners: number; endsOwner: boolean }>();
  for (const [owner, { finals }] of owners) {
    for (const [source, turns] of finals) {
      const choice = getOrAdd(choices, source, () => ({
        events: new Set(),
        listeners: 0,
        endsOwner: false,
      }));
      choice.listeners++;
      for (const [event, turn] of turns) {
        if (turn.live || turn.last.size) {
          choice.events.add(event);
          uses.push({ event, node: event, owner, last: turn.endsOwner });
        }
        choice.endsOwner ||= turn.endsOwner;
      }
      if (choice.listeners > 1 && (choice.events.size > 1 || choice.endsOwner)) return Infinity;
    }
  }
  if (!choices.size) return 0;
  // Put every clock in the order even when it only refills a line.
  for (const { owner, clock, from } of refills) {
    choices.get(clock)!.events.add(from);
    uses.push({ event: from, node: from, owner, last: false });
  }
  const order: Order[] = [...refills];
  for (const { clock } of refills) if (choices.get(clock)!.events.size > 1) return Infinity;
  for (const [index, spend] of spends.entries()) {
    const { owner, source, producer, range, last, after, before } = spend;
    // One milestone represents a spend from a saved or restored interval.
    // The same ordinary event can occur again in a different interval.
    const node = "spend/" + index;
    uses.push({ event: source, node, owner, producer, last, ...(after ? { after } : {}) });
    if (before) order.push({ owner, from: node, to: before, range, required: true });
    if (after) order.push({ owner, from: after, to: node, range, required: true });
    for (const to of choices.get(producer)?.events ?? [])
      order.push({ owner, from: node, to, range, required: true });
  }
  const occurrences = new Map<string, Use[]>();
  const liveUnder = new Map<string, Use[]>();
  for (const use of uses) {
    getOrAdd(occurrences, use.event, () => []).push(use);
    getOrAdd(liveUnder, use.owner, () => []).push(use);
    if (use.producer && use.producer !== use.owner)
      getOrAdd(liveUnder, use.producer, () => []).push(use);
  }
  for (const ending of endings) {
    for (const trigger of occurrences.get(ending.from) ?? []) {
      const own = trigger.owner === ending.owner;
      if (own && !ending.ending?.fixed && !trigger.last) continue;
      for (const earlier of liveUnder.get(ending.owner) ?? []) {
        if (earlier.node === trigger.node) continue;
        const listening = earlier.owner === ending.owner;
        const producing = earlier.producer === ending.owner;
        // This listener takes only one of its own last turns.
        if (own && listening && !producing && earlier.last) continue;
        // Different listeners can select their lines on a shared turn.
        const from = !own && earlier.event === trigger.event ? earlier.after : earlier.node;
        if (from) order.push({ ...ending, from, to: trigger.node, required: true });
      }
    }
  }
  return missedInCycles(order);
}

function missedInCycles(order: readonly Order[]) {
  if (!order.length) return 0;
  const { graph, nodes } = graphOf(order);
  let missed = 0;
  for (const component of Graph.stronglyConnectedComponents(graph)) {
    if (component.length < 2) continue;
    const members = new Set(component);
    const arrows = new Map<string, { to: string; sends: number }>();
    let owner: string | undefined;
    for (const { from, to, owner: listener, required } of order) {
      if (!members.has(nodes.get(from)!) || !members.has(nodes.get(to)!)) continue;
      if (required) return Infinity;
      owner ??= listener;
      if (owner !== listener) return Infinity;
      const arrow = getOrAdd(arrows, from, () => ({ to, sends: 0 }));
      if (arrow.to !== to) return Infinity;
      arrow.sends++;
    }
    // Each cycle with one distinct successor per occurrence is a ring.
    // Break it at its cheapest prerequisite. The rest can run in order.
    let least = Infinity;
    for (const { sends } of arrows.values()) least = Math.min(least, sends);
    missed += least;
  }
  return missed;
}
