import { Target } from "../Syntax.ts";
import type { Route } from "./routes.ts";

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

type Counts = ReadonlyMap<string, number>;
interface World {
  readonly counts: Counts;
  readonly ended: ReadonlySet<string>;
  readonly rounds: number;
}
interface Stretch extends World {
  readonly trigger: Trigger;
  readonly spent: Counts;
  readonly refilled: ReadonlySet<string>;
}
interface Turn extends Stretch {
  readonly rearmed: number;
  readonly waste: number;
  readonly asked: boolean;
}

const lineOf = (flow: Flow, { line }: Route) => flow.key + "#" + line;

/**
 * Whether one possible run records exactly `rounds` automatic sends and none tried here records more. A run takes native
 * events one at a time, through the choices the runner makes: each line restores its counter, selects one branch and spends,
 * then the notices follow in line order and an ending last. A total that no such run attains is not proved, whatever
 * arithmetic produced it.
 */
export function attains(flows: readonly Flow[], triggers: readonly Trigger[], rounds: number) {
  const listeners = new Map<string, Flow[]>();
  for (const flow of flows)
    for (const id of new Set(flow.ids)) listeners.set(id, [...(listeners.get(id) ?? []), flow]);
  const counts = new Map<string, number>();
  for (const flow of flows)
    for (const route of flow.routes)
      if (route.limit)
        counts.set(lineOf(flow, route), flow.saved?.get(route.line) ?? route.limit.count);

  const take = (world: World, trigger: Trigger): Turn => {
    const counts = new Map(world.counts);
    const ended = new Set(world.ended);
    const spent = new Map<string, number>();
    const refilled = new Set<string>();
    let { rounds } = world;
    let rearmed = 0;
    let waste = 0;
    let asked = false;
    const publish = (producer: string, event: string) => {
      for (const flow of listeners.get(producer) ?? []) {
        if (asked || ended.has(flow.key)) continue;
        const { ids, routes, key } = flow;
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
            if (route.send && !matches) waste += n;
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
            spent.set(line, (spent.get(line) ?? 0) + 1);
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
    return { trigger, counts, ended, rounds, spent, refilled, rearmed, waste, asked };
  };

  const possible = (world: World) =>
    triggers.flatMap((t) => (world.ended.has(t.producer) ? [] : [take(world, t)]));
  const safe = (world: World, turn: Turn) => !turn.asked && turn.ended.size === world.ended.size;
  const keyOf = ({ counts, ended }: World) => [...counts.values()].join() + "/" + [...ended].join();

  // Take a stretch of turns again and again in one step, for as long as every line keeps choosing as it did. A line that
  // came back to the count it started from chooses the same way. One that only went down does so until it runs short.
  const repeat = (from: World, turns: readonly Stretch[]): Stretch => {
    const last = turns.at(-1)!;
    const spent = new Map<string, number>();
    for (const turn of turns)
      for (const [line, n] of turn.spent) spent.set(line, (spent.get(line) ?? 0) + n);
    const refilled = new Set(turns.flatMap((turn) => [...turn.refilled]));
    let times = Infinity;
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
    for (const [line, n] of spent) spent.set(line, n * (times + 1));
    const rounds = last.rounds + times * (last.rounds - from.rounds);
    return { trigger: last.trigger, ended: last.ended, counts, rounds, spent, refilled };
  };

  // The time this takes follows the lines and steps, never their counts. Each ending retires a script or a native for good, so
  // there are at most as many endings as those. Between two endings a run may take this many stretches, however many turns
  // each one covers, and every stretch reads every line at most once per native event. A run that needs more proves nothing.
  const budget = triggers.length * (counts.size + 1) ** 2;
  const run = (start: World, ahead: boolean): number => {
    let world = start;
    let past: Stretch[] = [];
    const seen = new Set([keyOf(world)]);
    // Counts stretches since a script or a native last ended.
    let stretches = 0;
    const step = (turn: Turn) => {
      if (safe(world, turn)) {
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
    for (;;) {
      if (world.rounds > rounds) return Infinity;
      if (stretches > budget) return world.rounds;
      const turns = possible(world);
      const gain = (t: Turn) => t.rounds - world.rounds;
      let best: Turn | undefined;
      for (const t of turns)
        if (
          safe(world, t) &&
          gain(t) &&
          (!best || t.waste < best.waste || (t.waste === best.waste && gain(t) > gain(best)))
        )
          best = t;
      best ??= turns.find((t) => safe(world, t) && t.rearmed === 2);
      if (best) {
        step(best);
        continue;
      }
      const open = turns.filter((t) => !t.asked && !seen.has(keyOf(t)));
      let last = world.rounds;
      for (const t of turns) if (t.asked) last = Math.max(last, t.rounds);
      if (!open.length) return last;
      if (ahead) {
        let most = -1;
        for (const t of open) {
          const n = run(t, false);
          if (n === rounds || n === Infinity) return n;
          if (n > most) [most, best] = [n, t];
        }
        if (most <= last) return last;
      } else {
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
  const start = { counts, ended: new Set<string>(), rounds: 0 };
  const first = run(start, false);
  return first === rounds || (first !== Infinity && run(start, true) === rounds);
}
