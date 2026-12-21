import { Graph, Option, Result } from "effect";

import type { Range } from "../Syntax.ts";
import { fault } from "./location.ts";

export interface Allowance {
  readonly path: readonly number[];
  readonly line: number;
  readonly range: Range;
  readonly source: string;
  readonly refill?: string;
  readonly finalRefill: boolean;
  readonly survivingRefills?: number;
  readonly occurrences?: number;
  readonly terminalOwner?: string;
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
  readonly terminal?: boolean;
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
  let edges = automatic.filter((h) => !h.allowance || !totals.has(h.allowance));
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
  // Each owner gets one last occurrence. All its matching lines can
  // fire together, but a different source or event cannot also end it.
  const last = new Map<string, Map<string, number>>();
  let rounds = 0;
  for (const cap of caps) {
    if (!cap.automatic) continue;
    const total = totals.get(cap) ?? Infinity;
    if (!cap.terminalOwner || total !== cap.occurrences) {
      rounds += total;
      continue;
    }
    rounds += total - 1;
    const sends = last.get(cap.terminalOwner) ?? new Map<string, number>();
    sends.set(cap.source, (sends.get(cap.source) ?? 0) + 1);
    last.set(cap.terminalOwner, sends);
  }
  for (const sends of last.values()) {
    let most = 0;
    for (const count of sends.values()) most = Math.max(most, count);
    rounds += most;
  }
  return Result.succeed(
    Number.isSafeInteger(rounds)
      ? { _tag: "known" as const, rounds }
      : { _tag: "unknown" as const },
  );
}
