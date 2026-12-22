import { Graph, Option, Result } from "effect";

import type { Range } from "../Syntax.ts";
import { fault } from "./location.ts";
import type { Route } from "./routes.ts";
import { type Purse, spend } from "./work.ts";

interface Occurrences {
  readonly live: number;
  readonly total: number;
}

export const samePublishers = (a: readonly string[], b: readonly string[] | undefined) =>
  a.length === b?.length && a.every((id, i) => id === b[i]);

/** One producer's final answers: which of its turns can cause an event, and how often. */
export interface Answer {
  readonly producer: string;
  readonly turns: ReadonlyMap<string, number>;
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
  readonly answer?: Answer;
  readonly clock?: Answer;
  readonly mixedSource?: boolean;
  readonly retiresSource?: boolean;
  readonly survivingRefills?: number;
  readonly finalRefill: boolean;
  readonly occurrences?: number;
  /** Whose turn it is when this cap's owner takes its last one: the only child that can end it, or itself. */
  readonly last?: string;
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
  readonly route?: Route;
  readonly notice?: boolean;
  /** Its owner lives on after every turn that takes this hop. */
  readonly spares?: boolean;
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
}

// Count primary sends up to the next question or ending. A refill resets
// the counter before dispatch, even if that occurrence itself opens a question.
function finiteAllowances(work: Purse, caps: readonly Allowance[], edges: readonly Hop[]) {
  const totals = new Map<Allowance, number>();
  const bounds = new Map<string, number>();
  for (;;) {
    let changed = false;
    for (const cap of caps) {
      spend(work, cap.stops ? 1 + edges.length : 1);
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

// Building the graph of one hop, and walking it to its end, takes about as long as reading this many lines.
const WALKED = 20;
function graphOf(work: Purse, edges: readonly Hop[]) {
  spend(work, WALKED * edges.length);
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
function repeatable(work: Purse, edges: readonly Hop[], graph: ReturnType<typeof graphOf>) {
  const cyclic = new Set(
    Graph.stronglyConnectedComponents(graph.graph)
      .filter((c) => c.length > 1)
      .flat(),
  );
  const live = new Set<string>();
  for (const [name, index] of graph.nodes) if (cyclic.has(index)) live.add(name);
  for (const e of edges) if (e.from === e.to) live.add(e.from);
  for (const name of live) {
    spend(work, edges.length);
    for (const e of edges) if (e.from === name) live.add(e.to);
  }
  return live;
}

export function limits(work: Purse, hops: readonly Hop[], caps: readonly Allowance[]) {
  const automatic = hops.filter((h) => !h.question && !h.terminal);
  const totals = finiteAllowances(work, caps, automatic);
  let edges = automatic.filter((h) => !h.finite && (!h.allowance || !totals.has(h.allowance)));
  for (;;) {
    const graph = graphOf(work, edges);
    const cycle = Graph.findCycle(graph.graph);
    if (Option.isNone(cycle)) break;
    const live = repeatable(work, edges, graph);
    const kept = edges.filter((e) => !e.allowance || live.has(e.allowance.refill!));
    if (kept.length === edges.length) {
      const [range, ...related] = cycle.value.edges.map((i) => graph.hops.get(i)!.range);
      return Result.fail(
        fault("cycle", "An automatic loop can run without a limit.", range!, { related }),
      );
    }
    edges = kept;
  }
  const rounds = roundCount(work, caps, totals);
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
type Sends = ReturnType<typeof sendCount>;
const turnCount = () => ({ ...sendCount(), inner: 0n });
type Turns = Map<string, ReturnType<typeof turnCount>>;
const ownerCount = () => ({
  ...sendCount(),
  producers: new Map<string, string>(),
  finals: new Map<string, Turns>(),
});
type Owner = ReturnType<typeof ownerCount>;

function lastSend(total: number, occurrences: Occurrences) {
  return total > occurrences.live && total === occurrences.total ? 1 : 0;
}

function addSends(sends: Sends, event: string, live: number, last: number) {
  sends.live += BigInt(live);
  if (last) sends.last.set(event, (sends.last.get(event) ?? 0n) + BigInt(last));
}

// Take one turn per producer that answers once, and one last occurrence for the owner. A producer whose
// ordinary event was that last occurrence had not answered yet, so only what its own steps sent still counts.
function ownerRounds(work: Purse, { live, last, finals, producers }: Owner) {
  const events = new Set<string | undefined>([undefined, ...last.keys()]);
  for (const turns of finals.values())
    for (const turn of turns.values()) {
      spend(work, 1 + turn.last.size);
      for (const event of turn.last.keys()) events.add(event);
    }
  let most = 0n;
  for (const event of events) {
    const sends = (s: Sends) => s.live + (event === undefined ? 0n : (s.last.get(event) ?? 0n));
    let score = sends({ live, last });
    for (const [producer, turns] of finals) {
      const heard = [...turns.values()];
      spend(work, 1 + 2 * heard.length);
      const unheard =
        event !== undefined &&
        producers.get(event) === producer &&
        !heard.some((turn) => turn.last.has(event));
      let best = 0n;
      for (const turn of heard) {
        const n = turn.inner + (unheard ? 0n : sends(turn));
        if (n > best) best = n;
      }
      score += best;
    }
    if (score > most) most = score;
  }
  return most;
}

const turnFor = (owner: Owner, producer: string, turn: string) =>
  getOrAdd(
    getOrAdd(owner.finals, producer, () => new Map()),
    turn,
    turnCount,
  );

interface Need {
  readonly owner: Owner;
  readonly clock: Answer;
  readonly refill: string;
  readonly answer: Answer;
  readonly source: string;
  readonly sends: number;
}

// An upper limit: no run can send more. Start from every send each cap could make on its own, which `finiteAllowances` bounds by
// the turns its script can hear and by its count plus one full count for each refill. Then leave a send out only where two of
// them cannot share a run:
// - One producer answers once, so only its best turn counts. A turn is named by the producer and the occurrence that caused it,
//   and every notice, ending, send and refill of that turn goes by this one name. So two events of one turn never look like rivals.
// - One script has one last turn, so only the best occurrence for it counts.
// - Answers that wait for each other in a ring (`missedInRings`).
// Where a turn cannot be named, because several could cause the event, its sends are counted in full.
function roundCount(
  work: Purse,
  caps: readonly Allowance[],
  totals: ReadonlyMap<Allowance, number>,
) {
  const owners = new Map<string, Owner>();
  const hears = new Set<string>();
  const needs: Need[] = [];
  for (const { owner, automatic, answer, clock } of caps)
    if (automatic) for (const a of [answer, clock]) if (a) hears.add(owner + " " + a.producer);
  for (const cap of caps) {
    spend(work, 1 + (cap.answer?.turns.size ?? 0) + (cap.clock?.turns.size ?? 0));
    if (!cap.automatic) continue;
    const total = totals.get(cap) ?? Infinity;
    if (!Number.isSafeInteger(total)) return Infinity;
    const { answer, clock, refill, source, parent } = cap;
    const owner = getOrAdd(owners, cap.owner, ownerCount);
    const last = cap.last !== undefined && total > 0 && total === cap.occurrences ? 1 : 0;
    if (last) owner.producers.set(source, cap.producer);
    if (answer) {
      // The caller hears this same turn, so both spend on one choice of it.
      const shared = parent !== undefined && hears.has(parent + " " + answer.producer);
      const account = shared ? getOrAdd(owners, parent, ownerCount) : owner;
      for (const [event, available] of answer.turns) {
        let sends = Math.min(total, available);
        if (clock && refill && refill !== source && sends > cap.remaining) {
          if (clock.producer !== answer.producer) {
            const missing = sends - cap.remaining;
            needs.push({ owner: account, clock, refill, answer, source, sends: missing });
          } else if (!clock.turns.has(event)) sends = cap.remaining;
        }
        const turn = turnFor(account, answer.producer, event);
        const ends = last === 1 && sends === total ? 1 : 0;
        if (shared) turn.inner += BigInt(sends);
        else addSends(turn, source, sends - ends, ends);
      }
    } else if (last && parent !== undefined && hears.has(parent + " " + cap.last)) {
      // This send and the outward answer are one turn. The caller hears that answer.
      turnFor(getOrAdd(owners, parent, ownerCount), cap.last!, source).inner += 1n;
      addSends(owner, source, total - 1, 0);
    } else if (clock && cap.savedOccurrences && !cap.mixedSource) {
      const saved = Math.min(total, cap.remaining, cap.savedOccurrences.total);
      const savedLast = lastSend(saved, cap.savedOccurrences);
      addSends(owner, source, saved - savedLast, savedLast);
      if (cap.retiresSource) continue;
      const moreLive = total - last - saved + savedLast;
      for (const [event, available] of clock.turns) {
        const most = cap.count * Math.min(available, cap.survivingRefills ?? Infinity);
        const live = Math.min(moreLive, most);
        const extra = Math.min(last - savedLast, most - live);
        addSends(turnFor(owner, clock.producer, event), source, live, extra);
      }
    } else addSends(owner, source, total - last, last);
  }
  let rounds = -missedInRings(work, needs);
  for (const owner of owners.values()) rounds += ownerRounds(work, owner);
  return Number(rounds);
}

// Final answers can need each other's refills in a ring. The sends of its cheapest link are then out of reach.
function missedInRings(work: Purse, needs: readonly Need[]) {
  let missed = 0n;
  for (const owner of new Set(needs.map((n) => n.owner))) {
    const certain = ({ producer, turns }: Answer) => {
      const heard = owner.finals.get(producer);
      spend(work, 1 + turns.size + 2 * (heard?.size ?? 0));
      const [, ...rivals] = new Set([...turns.keys(), ...(heard?.keys() ?? [])]);
      return !rivals.length && ![...(heard?.values() ?? [])].some((turn) => turn.last.size);
    };
    const links = new Map<string, Map<string, number>>();
    for (const { owner: o, clock, refill, answer, source, sends } of needs) {
      spend(work);
      if (o !== owner || !certain(clock) || !certain(answer)) continue;
      const link = getOrAdd(links, refill, () => new Map<string, number>());
      link.set(source, (link.get(source) ?? 0) + sends);
    }
    const done = new Set<string>();
    for (const start of links.keys()) {
      const ring: number[] = [];
      let at = start;
      while (!done.has(at)) {
        done.add(at);
        const [next, ...others] = links.get(at) ?? [];
        if (!next || others.length) break;
        ring.push(next[1]);
        at = next[0];
        if (at === start) missed += BigInt(Math.min(...ring));
      }
    }
  }
  return missed;
}
