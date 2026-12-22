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
  /** The step and the input of each automatic send. */
  readonly sent: readonly (readonly [id: string, input: string])[];
}

const lineOf = (flow: Flow, { line }: Route) => flow.key + "#" + line;

/** Hears each event of a turn as it is said, with whoever has ended by then. */
type Said = (producer: string, event: string, ended: ReadonlySet<string>) => void;

/**
 * The turns of a job. A run takes native events one at a time, through the choices the runner makes: each line restores its
 * counter, selects one branch and spends, then the notices follow in line order and an ending last. With `stops`, a turn that
 * opens a question is the last one. Without it the others go on while the question waits. Each line a turn reads and each
 * count it copies comes off `work`. A turn stops halfway when none is left, and then says nothing about the runner.
 */
function turnsOf(
  flows: readonly Flow[],
  events: readonly Trigger[],
  stops: boolean,
  work = { left: Infinity },
) {
  const listeners = new Map<string, Flow[]>();
  const heard = new Set<string>();
  for (const flow of flows) {
    for (const id of new Set(flow.ids)) listeners.set(id, [...(listeners.get(id) ?? []), flow]);
    for (const { source, event } of flow.routes) heard.add(flow.ids[source] + "/" + event);
  }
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
  const take = (world: World, trigger: Trigger, said?: Said): Turn => {
    work.left -= world.counts.size + 1;
    const counts = new Map(world.counts);
    const ended = new Set(world.ended);
    const refilled = new Set<string>();
    let { rounds } = world;
    let rearmed = 0;
    let waste = 0;
    let asked = false;
    const sent: (readonly [string, string])[] = [];
    const publish = (producer: string, event: string) => {
      said?.(producer, event, ended);
      for (const flow of listeners.get(producer) ?? []) {
        if (asked || work.left <= 0 || ended.has(flow.key)) continue;
        const { ids, routes, key } = flow;
        work.left -= routes.length + 1;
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
          const send = route.send ?? route.answer;
          if (route.answer && flow.asks(route)) asked = stops;
          else if (send) {
            rounds += limit && !otherwise ? 1 : 0;
            sent.push([ids[send.slot]!, send.input]);
          } else if ("event" in target)
            if (Target.guards.ending(target)) answer = target.event.text;
            else names.push(target.event.text);
        }
        const over = answer ?? (event === "ended" && !heard ? event : undefined);
        if (over !== undefined) {
          ended.add(key);
          // Nothing reads the counts of a script that has ended, so they must not tell two worlds apart.
          for (const route of routes) counts.delete(lineOf(flow, route));
          names.push(over);
        }
        for (const name of names) publish(key, name);
      }
    };
    if (trigger.final) ended.add(trigger.producer);
    publish(trigger.producer, trigger.event);
    return { trigger, counts, ended, rounds, refilled, rearmed, waste, asked, sent };
  };

  const possible = (world: World) =>
    triggers.flatMap((t) => (world.ended.has(t.producer) ? [] : [take(world, t)]));
  const safe = (world: World, turn: Turn) => !turn.asked && turn.ended.size === world.ended.size;
  const keyOf = ({ counts, ended }: World) =>
    [...counts.values()].join() + "/" + [...ended].sort().join();

  // Take a stretch of turns again and again in one step, for as long as every line keeps choosing as it did. A line that
  // came back to the count it started from chooses the same way. One that only went down does so until it runs short.
  const repeat = (from: World, turns: readonly Stretch[]): Stretch => {
    const last = turns.at(-1)!;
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
    const rounds = last.rounds + times * (last.rounds - from.rounds);
    return { trigger: last.trigger, ended: last.ended, counts, rounds, refilled };
  };
  const start: World = { counts, ended: new Set<string>(), rounds: 0 };
  return { triggers, start, take, possible, safe, keyOf, repeat };
}

/**
 * Whether one possible run records exactly `rounds` automatic sends and none tried here records more. A total that no such
 * run attains is not proved, whatever arithmetic produced it.
 */
export function attains(flows: readonly Flow[], events: readonly Trigger[], rounds: number) {
  if (!rounds) return true;
  const { triggers, start, possible, safe, keyOf, repeat } = turnsOf(flows, events, true);
  // The time this takes follows the lines and steps, never their counts. Each ending retires a script or a native for good, so
  // there are at most as many endings as those. Between two endings a run may take this many stretches, however many turns
  // each one covers. A stretch reads a line once for each notice of the event that reaches it. A run that needs more stretches
  // proves nothing: a chain of eight or more caps, each refilled by the next, can be such a run.
  const budget = triggers.length * (start.counts.size + 1) ** 2;
  const run = (start: World, refillFirst: boolean, ahead: boolean): number => {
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

/** What a public input owes: one of `events` of `owner`, said while every step in `alive` can still take an input. */
export interface Owed {
  readonly owner: string;
  readonly events: readonly string[];
  readonly alive: ReadonlySet<string>;
}

// The most lines read and counts copied. It takes about a second to use up, however long, wide or deep the job is. The landing
// script needs 13,000 of it. It counts work and not time, and is no setting: a script must pass or fail alike on every computer.
const most = 10_000_000;
// Keeping a count takes memory too, so it costs more than reading one.
const keeping = 4;
// How many replies one word of anyone else costs. At 1, the shortest runs go first and a landing script uses up all of `most`.
const patience = 7;

/**
 * Whether one possible run leads from a public input to an event it owes. The input waits at one native, the last of
 * `first`. Any native may speak before it answers. When it does answer, the reply is in everything that turn says and
 * sends, and each send is a next place it can wait. `stepsTo` names every step an input passes, the native last.
 *
 * A turn that moves the reply on costs 1, any other turn costs `patience`, and the cheapest runs go first. Any other turn is
 * also taken many times in one step, for as long as every line keeps choosing the same. A no means only that no run was found
 * within `most`. This tries no run where one native speaks in the middle of another one's turn.
 */
export function reaches(
  flows: readonly Flow[],
  events: readonly Trigger[],
  first: ReadonlySet<string>,
  stepsTo: (id: string, input: string) => ReadonlySet<string>,
  owed: Owed,
) {
  const work = { left: most };
  const { triggers, start, take, safe, keyOf, repeat } = turnsOf(flows, events, false, work);
  const live = (ids: ReadonlySet<string>, ended: ReadonlySet<string>) =>
    [...ids].every((id) => !ended.has(id));
  const runs: { readonly world: World; readonly at: string }[][] = [];
  const seen = new Set<string>();
  const wait = (world: World, steps: ReadonlySet<string>, cost: number) => {
    const at = [...steps].at(-1);
    work.left -= world.counts.size + 1;
    // A native whose caller has ended is never heard, so waiting there is only wasted work.
    if (at === undefined || !live(steps, world.ended) || !live(owed.alive, world.ended)) return;
    const key = at + "|" + keyOf(world);
    if (seen.has(key)) return;
    seen.add(key);
    work.left -= keeping * (world.counts.size + world.ended.size + 10);
    (runs[cost] ??= []).push({ world, at });
  };
  wait(start, first, 0);
  for (let cost = 0; cost < runs.length; cost++) {
    for (const { world, at } of runs[cost] ?? []) {
      const here = new Set([at]);
      for (const trigger of triggers) {
        if (world.ended.has(trigger.producer)) continue;
        let kept = false;
        const turn = take(world, trigger, (id, event, ended) => {
          kept ||= id === owed.owner && owed.events.includes(event) && live(owed.alive, ended);
        });
        if (work.left <= 0) return false;
        // A crash answers nothing.
        if (trigger.producer === at && trigger.event !== "ended") {
          if (kept) return true;
          for (const [id, input] of turn.sent) wait(turn, stepsTo(id, input), cost + 1);
        }
        wait(turn, here, cost + patience);
        if (safe(world, turn)) wait(repeat(world, [turn]), here, cost + patience);
      }
    }
    // Finished runs are not needed again.
    delete runs[cost];
  }
  return false;
}
