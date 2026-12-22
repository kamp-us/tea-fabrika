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
  /** The step and the input of each automatic send. */
  readonly sent: readonly (readonly [id: string, input: string])[];
}

const lineOf = (flow: Flow, { line }: Route) => flow.key + "#" + line;

/** Hears each event of a turn as it is said, with whoever has ended by then. */
type Said = (producer: string, event: string, ended: ReadonlySet<string>) => void;

/**
 * The turns of a job. A run takes native events one at a time, through the choices the runner makes: each line restores its
 * counter, selects one branch and spends, then the notices follow in line order and an ending last. With `stops`, a turn that
 * opens a question is the last one. Without it the others go on while the question waits.
 */
function turnsOf(work: Purse, flows: readonly Flow[], events: readonly Trigger[], stops: boolean) {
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
  const take = (world: World, trigger: Trigger, said?: Said): Turn => {
    spend(work, 1 + world.counts.size + world.ended.size);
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

  const possible = (world: World) => {
    spend(work, triggers.length);
    return triggers.flatMap((t) => (world.ended.has(t.producer) ? [] : [take(world, t)]));
  };
  const safe = (world: World, turn: Turn) => !turn.asked && turn.ended.size === world.ended.size;
  const keyOf = ({ counts, ended }: World) => {
    spend(work, 1 + counts.size + ended.size);
    return [...counts.values()].join() + "/" + [...ended].sort().join();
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
  const start: World = { counts, ended: new Set<string>(), rounds: 0 };
  return { triggers, start, take, possible, safe, keyOf, repeat };
}

/**
 * Whether one possible run records exactly `rounds` automatic sends and none tried here records more. A total that no such
 * run attains is not proved, whatever arithmetic produced it. A search that empties its purse proves nothing either.
 */
export function attains(
  work: Purse,
  flows: readonly Flow[],
  events: readonly Trigger[],
  rounds: number,
) {
  if (!rounds) return true;
  const { triggers, start, possible, safe, keyOf, repeat } = turnsOf(work, flows, events, true);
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
interface Owed {
  readonly owner: string;
  readonly events: readonly string[];
  readonly alive: ReadonlySet<string>;
}

/**
 * For a native, every native event that spends or refills a count its next turn reads. A capped line that hears the turn reads
 * its own count. What spends that count, or fills it again, can be a script's event, and then the lines that say it matter too.
 */
function decidersOf(work: Purse, flows: readonly Flow[], triggers: readonly Trigger[]) {
  const heard = new Map<string, (readonly [Flow, Route])[]>();
  const causes = new Map<string, string[]>();
  const add = <A>(map: Map<string, A[]>, key: string, value: A) => {
    if (!map.get(key)?.push(value)) map.set(key, [value]);
  };
  const changes = ({ ids }: Flow, { source, event, limit }: Route) => {
    const refill = limit?.refill;
    return [
      ids[source] + "/" + event,
      ...(refill ? [ids[refill.source] + "/" + refill.event] : []),
    ];
  };
  for (const flow of flows) {
    spend(work, 1 + 3 * flow.routes.length);
    for (const route of flow.routes) {
      const [source, ...refill] = changes(flow, route);
      add(heard, source!, [flow, route]);
      if (!("event" in route.target)) continue;
      const said = flow.key + "/" + route.target.event.text;
      for (const key of [source!, ...refill]) add(causes, said, key);
    }
  }
  const known = new Map<string, ReadonlySet<string>>();
  return (at: string) => {
    const before = known.get(at);
    if (before) return before;
    spend(work, triggers.length);
    // Both sets grow while they are read.
    const said = new Set(triggers.flatMap((t) => (t.producer === at ? [at + "/" + t.event] : [])));
    const deciders = new Set<string>();
    for (const key of said) {
      const lines = heard.get(key) ?? [];
      spend(work, 1 + lines.length);
      for (const [flow, route] of lines) {
        if (route.limit) for (const change of changes(flow, route)) deciders.add(change);
        if ("event" in route.target) said.add(flow.key + "/" + route.target.event.text);
      }
    }
    for (const key of deciders) {
      const from = causes.get(key) ?? [];
      spend(work, 1 + from.length);
      for (const cause of from) deciders.add(cause);
    }
    known.set(at, deciders);
    return deciders;
  };
}

// How many replies one word of anyone else costs. With no such cost the shortest runs go first, and a landing script uses up
// all its work.
const patience = 7;
// The same for a word that changes nothing the next reply reads. It can still matter further on, so it is tried late, not never.
const idle = 70;

/**
 * Whether one possible run leads from a public input to an event it owes. The input waits at one native, the last of
 * `first`. Any native may speak before it answers. When it does answer, the reply is in everything that turn says and
 * sends, and each send is a next place it can wait. `stepsTo` names every step an input passes, the native last.
 *
 * A turn that moves the reply on costs 1, any other turn costs `patience` or `idle`, and the cheapest runs go first. Any
 * other turn is also taken many times in one step, for as long as every line keeps choosing the same. A no means only that
 * no run was found before `work` ran out. This tries no run where one native speaks in the middle of another one's turn.
 */
export function reaches(
  work: Purse,
  flows: readonly Flow[],
  events: readonly Trigger[],
  first: ReadonlySet<string>,
  stepsTo: (id: string, input: string) => ReadonlySet<string>,
  owed: Owed,
) {
  const { triggers, start, take, safe, keyOf, repeat } = turnsOf(work, flows, events, false);
  const live = (ids: ReadonlySet<string>, ended: ReadonlySet<string>) => {
    spend(work, ids.size);
    return [...ids].every((id) => !ended.has(id));
  };
  const decidersAt = decidersOf(work, flows, triggers);
  const runs: { readonly world: World; readonly at: string }[][] = [];
  const seen = new Set<string>();
  const wait = (world: World, steps: ReadonlySet<string>, cost: number) => {
    const at = [...steps].at(-1);
    // A native whose caller has ended is never heard, so waiting there is only wasted work.
    if (at === undefined || !live(steps, world.ended) || !live(owed.alive, world.ended)) return;
    const key = at + "|" + keyOf(world);
    if (seen.has(key)) return;
    seen.add(key);
    (runs[cost] ??= []).push({ world, at });
  };
  wait(start, first, 0);
  for (let cost = 0; cost < runs.length; cost++) {
    for (const { world, at } of runs[cost] ?? []) {
      const here = new Set([at]);
      const deciders = decidersAt(at);
      spend(work, triggers.length);
      for (const trigger of triggers) {
        if (world.ended.has(trigger.producer)) continue;
        let kept = false;
        const turn = take(world, trigger, (id, event, ended) => {
          kept ||= id === owed.owner && owed.events.includes(event) && live(owed.alive, ended);
        });
        // A crash answers nothing.
        if (trigger.producer === at && trigger.event !== "ended") {
          if (kept) return true;
          for (const [id, input] of turn.sent) wait(turn, stepsTo(id, input), cost + 1);
        }
        const decides = deciders.has(trigger.producer + "/" + trigger.event);
        const later = cost + (decides ? patience : idle);
        wait(turn, here, later);
        if (safe(world, turn)) wait(repeat(world, [turn]), here, later);
      }
    }
    // Finished runs are not needed again.
    delete runs[cost];
  }
  return false;
}
