import { Target, type Range } from "../Syntax.ts";
import type { Hop } from "./cycles.ts";
import type { Route } from "./routes.ts";
import { spend, type Purse } from "./work.ts";

export const keyOf = ({ source, event }: Pick<Route, "source" | "event">) => source + "/" + event;
export const refillKey = (route: Route) => (route.limit?.refill ? keyOf(route.limit.refill) : "");
interface Saying {
  readonly owner: string;
  readonly route: Route;
  readonly to: string;
}
interface Ending {
  readonly owner: string;
  /** Infinity when this event never ends it. */
  readonly by: number;
}
// What each occurrence of an event makes a listener say, and the occurrence that surely ends that listener.
export interface Certain {
  readonly says: Map<string, Saying[]>;
  readonly ends: Map<string, Ending[]>;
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
export interface Trace {
  readonly at: string;
  // How often each event that the walk counts has surely been said by now, this one included, and by the end of its turn.
  readonly said: Said;
  readonly turn: Said;
  // Scripts that said this event, or an event behind it, in a turn that cannot be their last.
  readonly spared: readonly string[];
  readonly ended: ReadonlySet<string>;
  readonly via: readonly Range[];
  readonly unverified: readonly Range[];
}

function covers(work: Purse, a: Said, b: Said) {
  spend(work, 1 + a.size);
  return [...a].every(([event, n]) => n <= (b.get(event) ?? 0));
}
export const start = (at: string) => ({
  at,
  said: new Map([[at, 1]]),
  turn: new Map([[at, 1]]),
  spared: [],
});

/**
 * What a walk has to look at. `ends` holds the endings that can come. `counted` holds the events the walk has to count: one that
 * ends a script once it has been said so often, and one that makes a script say such an event. How often any other event has been
 * said decides nothing, so two routes that differ only there are the same.
 *
 * These loops draw no work of their own. They run once in a check and go over each entry a few times, and the check drew work
 * for each entry before it wrote it. With a charge here a script of many endings and one short walk would cost more than reading
 * every line at every place did.
 */
function deciding({ says, ends: all }: Certain) {
  const ends = new Map<string, readonly Ending[]>();
  for (const [event, some] of all) {
    const real = some.filter(({ by }) => by < Infinity);
    if (real.length) ends.set(event, real);
  }
  const before = new Map<string, string[]>();
  for (const [event, sayings] of says)
    for (const { to } of sayings) if (!before.get(to)?.push(event)) before.set(to, [event]);
  const counted = new Set(ends.keys());
  // The set grows while it is read.
  for (const event of counted) for (const by of before.get(event) ?? []) counted.add(by);
  return { counted, ends };
}

function follow(
  work: Purse,
  { says }: Certain,
  counted: ReadonlySet<string>,
  prior: Trace,
  { owner, from, to, route, notice }: Hop,
) {
  // A fallback waits for the turn after its last allowed one.
  const wait = route?.otherwise ? route.limit!.remaining + 1 : 1;
  const at = Math.max(prior.said.get(from) ?? 1, wait);
  const say = (events: Said, n: number) =>
    counted.has(from) ? new Map(events).set(from, n) : events;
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
      for (const [out, n] of sums)
        if (n && counted.has(out)) next.set(out, Math.max(n, next.get(out) ?? 0));
    }
    return next;
  };
  const turn = relay(say(prior.turn, Math.max(at, prior.turn.get(from) ?? 1)), true);
  // A reply can only come back once the whole turn has been heard.
  const said = notice ? relay(say(prior.said, at), false) : new Map(turn);
  // An input is never counted: a line hears and says only events.
  if (counted.has(to)) {
    said.set(to, notice ? Math.max(1, said.get(to) ?? 0) : (said.get(to) ?? 0) + 1);
    turn.set(to, Math.max(said.get(to)!, turn.get(to) ?? 0));
  }
  return { said, turn };
}

/** The walk over the lines of one check. What it has to know of all lines is worked out once, on its first route. */
export function walkOver(work: Purse, hops: readonly Hop[], certain: Certain) {
  let lines: Map<string, { readonly hop: Hop; readonly closes: readonly string[] }[]> | undefined;
  let known: ReturnType<typeof deciding> | undefined;
  // The first look reads every line. Each later one pays for the lines it finds.
  const hearing = (at: string) => {
    spend(work, lines ? lines.get(at)?.length : hops.length);
    if (!lines) {
      lines = new Map();
      for (const hop of hops) {
        // Only the scripts that have surely ended here: at most one for each level its event came through. A line can name any
        // number of others, so no walk goes over those.
        const closes = (hop.closed ?? []).flatMap((c) => (c.always ? [c.owner] : []));
        const line = { hop, closes };
        if (!lines.get(hop.from)?.push(line)) lines.set(hop.from, [line]);
      }
    }
    return lines.get(at) ?? [];
  };
  return (first: Trace, followAnswers = false) => {
    const { counted, ends } = (known ??= deciding(certain));
    if (!counted.has(first.at)) first = { ...first, said: new Map(), turn: new Map() };
    const reached = new Map<string, Trace[]>([[first.at, [first]]]);
    const pending = [first];
    const related: Range[] = [];
    for (const prior of pending) {
      for (const { hop, closes } of hearing(prior.at)) {
        if (
          (hop.question && !followAnswers) ||
          prior.ended.has(hop.owner) ||
          // This branch waits until a script has said its last, and that script has not.
          closes.some((owner) => prior.spared.includes(owner))
        )
          continue;
        related.push(hop.range);
        spend(
          work,
          10 + 2 * prior.ended.size + prior.spared.length + prior.via.length + prior.said.size,
        );
        // Many events of one turn can report the same ending.
        const ended = new Set([...prior.ended, ...closes]);
        if (hop.terminal) ended.add(hop.owner);
        const order = follow(work, certain, counted, prior, hop);
        for (const [event, n] of order.said) {
          spend(work, 1 + (ends.get(event)?.length ?? 0));
          for (const { owner, by } of ends.get(event) ?? [])
            // Its own listener still takes the turn that hears this one.
            if (n - (event === hop.to ? 1 : 0) >= by) ended.add(owner);
        }
        const spared = hop.notice ? [...prior.spared, ...(hop.spares ? [hop.owner] : [])] : [];
        const seen = reached.get(hop.to) ?? [];
        // Two routes can meet here with different children still alive.
        // A prior visit covers this one only if it could take every remaining step.
        if (
          seen.some((t) => {
            spend(work, 1 + t.ended.size * ended.size + t.spared.length * spared.length);
            return (
              [...t.ended].every((id) => ended.has(id)) &&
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
  };
}
