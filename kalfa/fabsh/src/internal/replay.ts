import { Target } from "../Syntax.ts";
import type { Route } from "./routes.ts";
import { type Purse, spend } from "./work.ts";

/** One script as its runner sees it: whom it hears, its lines in order, and what each may still spend. */
export interface Flow {
  readonly key: string;
  readonly ids: readonly string[];
  readonly routes: readonly Route[];
  readonly saved: ReadonlyMap<number, number> | undefined;
  readonly asks: (route: Route) => boolean;
}
export interface Trigger {
  readonly producer: string;
  readonly event: string;
  readonly final: boolean;
}

interface World {
  readonly counts: ReadonlyMap<string, number>;
  readonly ended: ReadonlySet<string>;
  readonly rounds: number;
}
/** One turn, or the same turns taken many times over. */
interface Stretch extends World {
  readonly trigger: Trigger;
  readonly refilled: ReadonlySet<string>;
}
interface Turn extends Stretch {
  /** 2 when it fills a send line that had run out, 1 when it only tops one up. */
  readonly rearmed: number;
  /** The sends its refills throw away unspent, and the endings they make possible again. */
  readonly waste: number;
  readonly asked: boolean;
}

const lineOf = (flow: Flow, { line }: Route) => flow.key + "#" + line;

/**
 * Whether one possible run records exactly `rounds` automatic sends and none tried here records more. A run takes native
 * events one at a time, through the choices the runner makes: each line restores its counter, selects one branch and spends,
 * then the notices follow in line order and an ending last. A total that no such run attains is not proved, whatever
 * arithmetic produced it. A search that empties its purse proves nothing either.
 */
export function attains(
  work: Purse,
  flows: readonly Flow[],
  events: readonly Trigger[],
  rounds: number,
) {
  if (!rounds) return true;
  const listeners = new Map<string, Flow[]>();
  const heard = new Set<string>();
  for (const flow of flows) {
    spend(work, flow.ids.length + 3 * flow.routes.length);
    for (const id of new Set(flow.ids)) {
      listeners.set(id, listeners.get(id) ?? []);
      listeners.get(id)!.push(flow);
    }
    for (const { source, event } of flow.routes) heard.add(flow.ids[source] + "/" + event);
  }
  spend(work, 3 * events.length);
  // Two aliases can name one native. A crash matters only where a line waits for it.
  const triggers = [
    ...new Map(events.map((t) => [t.producer + "/" + t.event, t])).entries(),
  ].flatMap(([key, t]) => (t.event !== "ended" || heard.has(key) ? [t] : []));
  const counts = new Map<string, number>();
  for (const flow of flows)
    for (const route of flow.routes)
      if (route.limit)
        counts.set(lineOf(flow, route), flow.saved?.get(route.line) ?? route.limit.count);

  // An event heard once spends once, so a refill of its line never loses a send.
  const once = new Set(triggers.flatMap((t) => (t.final ? [t.producer + "/" + t.event] : [])));
  const take = (world: World, trigger: Trigger): Turn => {
    spend(work, 1 + world.counts.size + world.ended.size);
    const counts = new Map(world.counts);
    const ended = new Set(world.ended);
    const refilled = new Set<string>();
    let { rounds } = world;
    let rearmed = 0;
    let waste = 0;
    let asked = false;
    const publish = (producer: string, event: string) => {
      for (const flow of listeners.get(producer) ?? []) {
        if (asked || ended.has(flow.key)) continue;
        const { ids, routes, key } = flow;
        spend(work, 1 + routes.length);
        const names: string[] = [];
        let answer: string | undefined;
        let heard = false;
        let exhausted = false;
        for (const route of routes) {
          const { limit, otherwise, target } = route;
          const line = lineOf(flow, route);
          const refill = limit?.refill;
          const matches = ids[route.source] === producer && route.event === event;
          if (!otherwise && refill && ids[refill.source] === producer && refill.event === event) {
            const n = counts.get(line)!;
            if (route.send && n < limit.count) rearmed = Math.max(rearmed, n ? 1 : 2);
            const spends = ids[route.source] + "/" + route.event;
            if (route.send && !matches && !once.has(spends)) waste += n;
            if (Target.guards.ending(target) && !n) waste++;
            counts.set(line, limit.count);
            refilled.add(line);
          }
          if (!matches) continue;
          heard = true;
          // The fallback follows its primary, which has just seen the same count.
          if (limit && otherwise) {
            if (!exhausted) continue;
          } else if (limit) {
            const n = counts.get(line)!;
            exhausted = n === 0;
            if (exhausted) continue;
            counts.set(line, n - 1);
          }
          if (route.answer && flow.asks(route)) asked = true;
          else if (route.send ?? route.answer) rounds += limit && !otherwise ? 1 : 0;
          else if ("event" in target)
            if (Target.guards.ending(target)) answer = target.event.text;
            else names.push(target.event.text);
        }
        const over = answer ?? (event === "ended" && !heard ? event : undefined);
        if (over !== undefined) {
          ended.add(key);
          names.push(over);
        }
        for (const name of names) publish(key, name);
      }
    };
    if (trigger.final) ended.add(trigger.producer);
    publish(trigger.producer, trigger.event);
    return { trigger, counts, ended, rounds, refilled, rearmed, waste, asked };
  };

  const possible = (world: World) => {
    spend(work, triggers.length);
    return triggers.flatMap((t) => (world.ended.has(t.producer) ? [] : [take(world, t)]));
  };
  const safe = (world: World, turn: Turn) => !turn.asked && turn.ended.size === world.ended.size;
  const keyOf = ({ counts, ended }: World) => {
    spend(work, 1 + counts.size + ended.size);
    return [...counts.values()].join() + "/" + [...ended].join();
  };

  // Take a stretch of turns again and again in one step, for as long as every line keeps choosing as it did. A line that
  // came back to the count it started from chooses the same way. One that only went down does so until it runs short.
  const repeat = (from: World, turns: readonly Stretch[]): Stretch => {
    const last = turns.at(-1)!;
    const refilled = new Set(turns.flatMap((turn) => [...turn.refilled]));
    let times = Infinity;
    spend(work, turns.length + 2 * from.counts.size);
    for (const [line, before] of from.counts) {
      const after = last.counts.get(line)!;
      if (after === before) continue;
      if (after > before || refilled.has(line)) return last;
      times = Math.min(times, Math.floor(after / (before - after)));
    }
    if (times === Infinity || times < 1) return last;
    const counts = new Map(last.counts);
    for (const [line, after] of last.counts)
      counts.set(line, after - times * (from.counts.get(line)! - after));
    const rounds = last.rounds + times * (last.rounds - from.rounds);
    return { trigger: last.trigger, ended: last.ended, counts, rounds, refilled };
  };

  // The time this takes follows the lines and steps, never their counts. Each ending retires a script or a native for good, so
  // there are at most as many endings as those. Between two endings a run may take this many stretches, however many turns
  // each one covers. A stretch reads a line once for each notice of the event that reaches it. A run that needs more stretches
  // proves nothing: a chain of eight or more caps, each refilled by the next, can be such a run.
  const budget = triggers.length * (counts.size + 1) ** 2;
  const run = (start: World, refillFirst: boolean, ahead: boolean): number => {
    let world = start;
    let past: Stretch[] = [];
    const seen = new Set([keyOf(world)]);
    // Counts stretches since a script or a native last ended.
    let stretches = 0;
    const step = (turn: Turn) => {
      if (safe(world, turn)) {
        spend(work, past.length);
        const once = repeat(world, [turn]);
        const i = past.findLastIndex((p) => p.trigger === turn.trigger);
        const since = [...past.slice(i + 1), once];
        const again = i < 0 ? once : repeat(past[i]!, since);
        if (again === once) past.push(once);
        else past.splice(i + 1, Infinity, again);
        world = again;
      } else {
        past = [];
        world = turn;
        if (!turn.asked) stretches = -1;
      }
      stretches++;
      seen.add(keyOf(world));
    };
    // The run may stop at any point. A turn that asks can only be its last.
    let most = 0;
    for (;;) {
      const turns = possible(world);
      for (const t of [world, ...turns]) most = Math.max(most, t.rounds);
      if (most > rounds) return Infinity;
      if (most === rounds || stretches > budget) return most;
      const gain = (t: Turn) => t.rounds - world.rounds;
      // Take what costs nothing first: a send that ends no one and wastes least, or a refill of an empty line.
      const refill = turns.find((t) => safe(world, t) && t.rearmed === 2);
      let best = refillFirst && !refill?.waste ? refill : undefined;
      for (const t of best ? [] : turns)
        if (
          safe(world, t) &&
          gain(t) &&
          (!best || t.waste < best.waste || (t.waste === best.waste && gain(t) > gain(best)))
        )
          best = t;
      best ??= refill;
      if (best) {
        step(best);
        continue;
      }
      // Every turn left ends someone, wastes something or sends nothing.
      const open = turns.filter((t) => !t.asked && !seen.has(keyOf(t)));
      if (!open.length) return most;
      if (ahead) {
        let further = most;
        for (const t of open) {
          const n = run(t, refillFirst, false);
          if (n === rounds || n === Infinity) return n;
          if (n > further) [further, best] = [n, t];
        }
        if (further === most) return most;
      } else {
        // Weigh what a turn sends, plus the best next turn it leaves to each producer.
        const rank = (t: Turn) => {
          if (safe(world, t)) return Infinity;
          const after = new Map<string, number>();
          for (const next of possible(t)) {
            const { producer } = next.trigger;
            after.set(producer, Math.max(after.get(producer) ?? 0, next.rounds - t.rounds));
          }
          let left = gain(t);
          for (const n of after.values()) left += n;
          return left * 4 + Math.min(1, t.rearmed) - (t.waste ? 2 : 0);
        };
        best = open.map((t) => [t, rank(t)] as const).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      }
      step(best!);
    }
  };
  // First the ranked choice alone. If that falls short, try every choice at each such point, and finish each by rank.
  const start = { counts, ended: new Set<string>(), rounds: 0 };
  const plans = [false, true].flatMap((ahead) => [
    { refillFirst: false, ahead },
    { refillFirst: true, ahead },
  ]);
  for (const { refillFirst, ahead } of plans) {
    const sent = run(start, refillFirst, ahead);
    if (sent === rounds) return true;
    if (sent === Infinity) return false;
  }
  return false;
}
