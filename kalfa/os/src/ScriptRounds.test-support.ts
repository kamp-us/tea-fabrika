import { type checkPaths, inspectScript } from "@kalfa/fabsh";
import { Program } from "@kalfa/program";
import { Result, Schema } from "effect";

import { type Inspected, select } from "./ScriptDecision.ts";

/** One selected step of a job. A script carries its checked contract, a native only what it may emit. */
interface Step {
  readonly declaration: Program.Declaration;
  readonly contract?: Inspected;
  readonly steps: readonly Step[];
}

type Item = readonly [slot: number, event: string];
interface Instance {
  readonly step: Step;
  readonly parent: number;
  readonly slot: number;
  readonly children: number[];
  readonly events: readonly (readonly [name: string, final: boolean])[];
}
interface State {
  readonly ended: readonly boolean[];
  /** The remaining count of each line, in line order. */
  readonly counts: readonly (readonly number[])[];
  /** What each script still has to hear from the last turn of one child. */
  readonly heard: readonly (readonly Item[])[];
  /** Where the reply to a followed public input is: at a native, or on one item a script will hear. */
  readonly reply?: readonly [instance: number, item: number] | undefined;
  readonly asked?: boolean;
}
/** What one script decided on one item, as the runner saves it. */
interface Turn {
  readonly item: Item;
  readonly counts: readonly number[];
  readonly rounds: number;
  readonly published: readonly (readonly [name: string, final: boolean])[];
  readonly sends: readonly (readonly [slot: number, input: string])[];
  readonly asks: boolean;
}

type Saved = NonNullable<NonNullable<Parameters<typeof checkPaths>[1]>["counts"]>;
interface Next {
  readonly state: State;
  readonly rounds: number;
  readonly outcome?: string;
  readonly live?: boolean;
  /** Who took this turn: a native saying an event, or a script deciding on what it heard. */
  readonly by?: { readonly id: number; readonly said?: string; readonly turn?: Turn };
}

const isFinal = (schema: Schema.Top) => Schema.resolveAnnotations(schema)?.final === true;

function instancesOf(root: Step) {
  const all: Instance[] = [];
  const add = (step: Step, parent: number, slot: number) => {
    const id = all.length;
    const events = step.contract
      ? []
      : Object.entries(step.declaration.events).map(([n, s]) => [n, isFinal(s)] as const);
    const instance: Instance = { step, parent, slot, children: [], events };
    all.push(instance);
    for (const [i, child] of step.steps.entries()) instance.children.push(add(child, id, i));
    return id;
  };
  add(root, -1, 0);
  return all;
}

/**
 * Every state a job can reach when each native may emit any event it declares, at any time. Each turn is the product's own
 * `select`: it restores counters, chooses one branch per line and spends. Nothing here reads the checked limits or lifetimes.
 *
 * A script hears one item at a time, in the order its child's turn published them, with an ending last. A child runs again only
 * once its caller has heard its last turn: a later turn of that child could always have waited. A caller may lag any time behind
 * a live child, so a child whose caller has ended still takes the turns it could have taken before. Nobody hears those.
 */
function explorer(root: Step) {
  const all = instancesOf(root);
  const turns = all.map(() => new Map<string, Turn>());
  const endsHeard = all.map(
    ({ parent, slot }) =>
      parent >= 0 &&
      all[parent]!.step.contract!.routes.some((r) => r.source === slot && r.event === "ended"),
  );
  const turn = (id: number, counts: readonly number[], [slot, event]: Item) => {
    const key = counts.join() + "/" + slot + "/" + event;
    const prior = turns[id]!.get(key);
    if (prior) return prior;
    const contract = all[id]!.step.contract!;
    const saved = {
      children: [],
      activation: {},
      progress: [],
      actions: [],
      reviews: [],
      counts: counts.flatMap((remaining, line) => (remaining < 0 ? [] : [{ line, remaining }])),
    };
    const { selected, counts: next } = select(contract, saved, slot, event, []);
    const after = [...counts];
    for (const { line, remaining } of next) after[line] = remaining;
    const names = selected.flatMap(({ target }) =>
      "event" in target ? [[target.event.text, target._tag === "ending"] as const] : [],
    );
    const result: Turn = {
      item: [slot, event],
      counts: after,
      rounds: selected.filter((r) => r.send && r.limit && !r.otherwise).length,
      // `choose` publishes notices in line order and its answer after them.
      published: [...names.filter(([, final]) => !final), ...names.filter(([, final]) => final)],
      sends: selected.flatMap(({ send }) => (send ? [[send.slot, send.input] as const] : [])),
      asks: selected.some((r) => r.answer),
    };
    turns[id]!.set(key, result);
    return result;
  };
  const path = (id: number): readonly number[] => {
    const { parent, slot } = all[id]!;
    return parent < 0 ? [] : [...path(parent), slot];
  };
  const start = (saved: Saved): State => {
    const savedAt = (path: readonly number[], line: number) =>
      saved.find((s) => s.line === line && s.path.join("/") === path.join("/"))?.remaining;
    return {
      ended: all.map(() => false),
      counts: all.map(({ step }, id) => {
        const counts: number[] = [];
        for (const { line, limit } of step.contract?.routes ?? [])
          counts[line] = limit ? (savedAt(path(id), line) ?? limit.count) : -1;
        return counts;
      }),
      heard: all.map(() => []),
    };
  };
  /** The native a public input reaches, or none once a step on the way has ended. */
  const recipient = (ended: State["ended"], id: number, input: string): number | undefined => {
    if (ended[id]) return;
    const { step, children } = all[id]!;
    if (!step.contract) return id;
    const send = step.contract.inputs.get(input)!;
    return recipient(ended, children[send.slot]!, send.input);
  };
  /** Each next state, with the automatic sends that turn recorded and the public event a followed reply reached. */
  const next = (state: State, follow?: string) => {
    const out: Next[] = [];
    const { ended, counts, heard, reply } = state;
    const publish = (
      id: number,
      names: readonly string[],
      own: Pick<State, "ended" | "counts" | "heard">,
      rounds: number,
      replied: number,
      by: NonNullable<Next["by"]>,
      rest: Partial<State> = {},
    ) => {
      const { parent, slot } = all[id]!;
      const hears = names.length > 0 && parent >= 0 && !own.ended[parent];
      const items = own.heard.map((q, i) =>
        i === parent && hears ? names.map((n) => [slot, n] as const) : q,
      );
      out.push({
        state: {
          ...own,
          heard: items,
          reply: replied >= 0 && hears ? [parent, replied] : undefined,
          ...rest,
        },
        rounds,
        by,
      });
    };
    if (follow !== undefined && !reply) {
      const at = recipient(ended, 0, follow);
      if (at !== undefined) out.push({ state: { ...state, reply: [at, 0] }, rounds: 0 });
    }
    for (const [id, { parent, events, step, children }] of all.entries()) {
      if (ended[id]) continue;
      const free = parent < 0 || ended[parent] || !heard[parent]!.length;
      if (!step.contract) {
        if (!free) continue;
        const asked = reply?.[0] === id;
        for (const [name, final] of [
          ...events,
          ...(endsHeard[id] ? [["ended", true] as const] : []),
        ]) {
          const own = { ended: final ? ended.with(id, true) : ended, counts, heard };
          const by = { id, said: name };
          publish(id, [name], own, 0, -1, by, asked && final ? {} : { reply });
          if (asked && name !== "ended") publish(id, [name], own, 0, 0, by);
        }
        continue;
      }
      if (free && endsHeard[id])
        publish(id, ["ended"], { ended: ended.with(id, true), counts, heard }, 0, -1, {
          id,
          said: "ended",
        });
      const [item, ...later] = heard[id]!;
      if (!item) continue;
      const taken = turn(id, counts[id]!, item);
      const { published, rounds, sends, asks, counts: after } = taken;
      const by = { id, turn: taken };
      if (!free && published.length) continue;
      const over =
        published.at(-1)?.[1] ||
        (item[1] === "ended" && !published.length && !sends.length && !asks);
      const own = {
        ended: over ? ended.with(id, true) : ended,
        counts: counts.with(id, over ? [] : after),
        heard: heard.with(id, over ? [] : later),
      };
      const names = published.map(([name]) => name);
      const mine = reply && reply[0] === id;
      const kept = mine
        ? over || reply[1] === 0
          ? undefined
          : ([id, reply[1] - 1] as const)
        : reply;
      publish(id, names, own, rounds, -1, by, { reply: kept, ...(asks ? { asked: true } : {}) });
      if (!mine || reply[1] !== 0) continue;
      for (const [i, name] of names.entries())
        if (parent < 0)
          out.push({
            state: { ...own, reply: undefined },
            rounds,
            outcome: name,
            live: recipient(own.ended, 0, follow!) !== undefined,
          });
        else publish(id, names, own, rounds, i, by);
      for (const [slot, input] of sends) {
        const at = recipient(own.ended, children[slot]!, input);
        if (at !== undefined) publish(id, names, own, rounds, -1, by, { reply: [at, 0] });
      }
    }
    return out;
  };
  return { all, start, next, path };
}
const keyOf = ({ ended, counts, heard, reply, asked }: State) =>
  JSON.stringify([ended.map(Number), counts, heard, reply, asked]);

/** The most automatic sends any order can record before the next question. `Infinity` when a paying turn can repeat. */
export function mostRounds(root: Step, saved: Saved = [], most = Infinity) {
  const { start, next } = explorer(root);
  const states = [start(saved)];
  const index = new Map([[keyOf(states[0]!), 0]]);
  const edges: (readonly [to: number, rounds: number])[][] = [];
  for (const state of states) {
    if (states.length > most) return undefined;
    const from: (readonly [number, number])[] = [];
    edges.push(from);
    if (state.asked) continue;
    for (const { state: to, rounds } of next(state)) {
      const key = keyOf(to);
      let id = index.get(key);
      if (id === undefined) {
        id = states.length;
        index.set(key, id);
        states.push(to);
      }
      from.push([id, rounds]);
    }
  }
  return longest(edges);
}

// Tarjan's components come out in reverse order, so each one's successors are scored first.
function longest(edges: readonly (readonly (readonly [number, number])[])[]) {
  const seen: number[] = [];
  const low: number[] = [];
  const group: number[] = [];
  const best: number[] = [];
  const open: number[] = [];
  let count = 0;
  const work = [{ at: 0, i: 0 }];
  while (work.length) {
    const top = work.at(-1)!;
    const { at } = top;
    if (top.i === 0) {
      seen[at] = low[at] = count++;
      open.push(at);
    }
    const edge = edges[at]![top.i++];
    if (edge) {
      const [to] = edge;
      if (seen[to] === undefined) work.push({ at: to, i: 0 });
      else if (group[to] === undefined) low[at] = Math.min(low[at]!, seen[to]);
      continue;
    }
    work.pop();
    const caller = work.at(-1);
    if (caller) low[caller.at] = Math.min(low[caller.at]!, low[at]!);
    if (low[at] !== seen[at]) continue;
    const members = open.splice(open.indexOf(at));
    const id = best.length;
    for (const m of members) group[m] = id;
    let rounds = 0;
    for (const m of members)
      for (const [to, n] of edges[m]!)
        rounds = Math.max(rounds, group[to] === id ? (n ? Infinity : 0) : n + best[group[to]!]!);
    best.push(rounds);
  }
  return best.at(-1)!;
}

/** The public events a reply to `input` can lead to, and those that leave the input's own steps alive. */
export function resultsOf(root: Step, input: string, most = Infinity) {
  const { start, next } = explorer(root);
  const states = [start([])];
  const index = new Set([keyOf(states[0]!)]);
  const reached = new Set<string>();
  const live = new Set<string>();
  for (const state of states) {
    if (states.length > most) return undefined;
    for (const { state: to, outcome, live: lives } of next({ ...state, asked: false }, input)) {
      if (outcome !== undefined) {
        reached.add(outcome);
        if (lives) live.add(outcome);
      }
      const key = keyOf({ ...to, asked: false });
      if (index.has(key)) continue;
      index.add(key);
      states.push(to);
    }
  }
  return { reached, live };
}

/**
 * One whole job on one seed: natives speak in a random order, and each word is followed until every script has decided on it.
 * Returns what each native said and the turns each step took, by its path of slots.
 */
export function play(root: Step, random: () => number, words: number) {
  const { all, start, next, path } = explorer(root);
  let state = start([]);
  let rounds = 0;
  const said: {
    readonly path: readonly number[];
    readonly event: string;
    readonly turns: { readonly path: readonly number[]; readonly turn: Turn }[];
  }[] = [];
  const live = (id: number): boolean => id < 0 || (!state.ended[id] && live(all[id]!.parent));
  while (said.length < words && !state.asked) {
    const open = next(state).filter(({ by }) => by?.said && by.said !== "ended" && live(by.id));
    if (!open.length) break;
    const native = open[Math.floor(random() * open.length)]!;
    const turns: (typeof said)[number]["turns"] = [];
    said.push({ path: path(native.by!.id), event: native.by!.said!, turns });
    state = native.state;
    for (;;) {
      const heard = next(state).find(({ by }) => by?.turn);
      if (!heard) break;
      ({ state } = heard);
      rounds += heard.rounds;
      turns.push({ path: path(heard.by!.id), turn: heard.by!.turn! });
    }
  }
  return { said, rounds };
}

type Trigger = readonly [slot: number, event: string];
type Action =
  | { readonly send: Trigger }
  | { readonly ask: Trigger }
  | { readonly notice: string }
  | { readonly ending: string };
interface Line {
  readonly from: Trigger;
  readonly to: Action;
  readonly cap?: { readonly count: number; readonly per?: Trigger; readonly after: Action };
}
interface Native {
  readonly name: string;
  readonly events: readonly (readonly [name: string, final: boolean])[];
}
export interface Draft {
  readonly name: string;
  readonly slots: readonly (Draft | Native)[];
  readonly inputs: ReadonlyMap<string, Trigger>;
  readonly lines: readonly Line[];
}

// The same seed always draws the same scripts, so the counts a law states can be checked again.
export function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

const natives: readonly Native[] = [
  { name: "one", events: [["a", false]] },
  {
    name: "two",
    events: [
      ["a", false],
      ["b", false],
    ],
  },
  {
    name: "mixed",
    events: [
      ["a", false],
      ["f", true],
    ],
  },
  {
    name: "rival",
    events: [
      ["f", true],
      ["g", true],
    ],
  },
  { name: "once", events: [["f", true]] },
];
const sink: Native = { name: "sink", events: [] };
export const isDraft = (step: Draft | Native): step is Draft => "lines" in step;
const actionsOf = ({ lines }: Draft) =>
  lines.flatMap(({ to, cap }) => (cap ? [to, cap.after] : [to]));
const endingsOf = (d: Draft) =>
  new Set(actionsOf(d).flatMap((a) => ("ending" in a ? [a.ending] : [])));
const eventsOf = (step: Draft | Native): string[] =>
  isDraft(step)
    ? [
        ...endingsOf(step),
        ...new Set(actionsOf(step).flatMap((a) => ("notice" in a ? [a.notice] : []))),
      ]
    : step.events.map(([name]) => name);
const inputsOf = (step: Draft | Native) => (isDraft(step) ? [...step.inputs.keys()] : ["go"]);

/** One script of one to `levels` calls: rival and separate children, wrappers, and capped lines on any event of either. */
export function draw(random: () => number, levels: number, questions: boolean) {
  let scripts = 0;
  const int = (n: number) => Math.floor(random() * n);
  const pick = <A>(items: readonly A[]) => items[int(items.length)]!;
  const visit = (level: number): Draft => {
    const name = "s" + scripts++;
    const slots: (Draft | Native)[] = [];
    const size = 1 + int(2);
    while (slots.length < size)
      slots.push(
        level > 1 && (!slots.length || random() < 0.4)
          ? visit(level - 1)
          : slots.length && random() < 0.4
            ? slots[0]!
            : pick(natives),
      );
    const last = slots.length;
    const inputs = new Map(
      slots.flatMap((step, slot) =>
        inputsOf(step).map((input, i) => ["i" + slot + i, [slot, input] as const] as const),
      ),
    );
    slots.push(sink);
    const triggers = slots.flatMap((step, slot) => eventsOf(step).map((e) => [slot, e] as const));
    if (!triggers.length) return visit(level);
    const record: Action = { send: [last, "go"] };
    const target = (): Action => {
      const slot = int(last);
      const at = random();
      if (at < 0.35) return record;
      if (at < 0.42) return { send: [slot, pick(inputsOf(slots[slot]!))] };
      if (at < 0.75) return { notice: pick(["x", "pushed"]) };
      if (questions && at < 0.85) return { ask: [slot, pick(inputsOf(slots[slot]!))] };
      return { ending: pick(["z", "w"]) };
    };
    const line = (from: Trigger): Line => {
      if (random() < 0.4) return { from, to: target() };
      const per = random() < 0.5 ? { per: random() < 0.3 ? from : pick(triggers) } : {};
      const to = random() < 0.7 ? record : target();
      return { from, to, cap: { count: 1 + int(3), ...per, after: target() } };
    };
    // A wrapper passes each event on, one name for one name.
    const relay = level > 1 && random() < 0.15;
    const lines = triggers.map((from): Line => {
      if (!relay) return line(from);
      const step = slots[from[0]]!;
      const final = isDraft(step) && endingsOf(step).has(from[1]);
      return { from, to: final ? { ending: from[1] } : { notice: from[1] } };
    });
    while (!relay && lines.length < 5 && random() < 0.55) lines.push(line(pick(triggers)));
    for (let i = lines.length - 1; i > 0; i--) {
      const j = int(i + 1);
      [lines[i], lines[j]] = [lines[j]!, lines[i]!];
    }
    return { name, slots, inputs, lines };
  };
  return visit(1 + int(levels));
}

export function textOf({ slots, inputs, lines }: Draft) {
  const at = ([slot, name]: Trigger) => `@p${slot}.${name}`;
  const on = ([slot, event]: Trigger) => `@p${slot}: ${event}`;
  const action = (a: Action) => {
    if ("send" in a) return at(a.send) + " { notes: commit }";
    if ("ask" in a) return "? -> " + at(a.ask);
    return "notice" in a ? a.notice : a.ending + "!";
  };
  const outputs = new Set(
    lines.flatMap(({ to, cap }) =>
      [to, cap?.after].flatMap((a) => (a && "ending" in a ? [a.ending] : [])),
    ),
  );
  return [
    "from . use " + [...new Set(slots.map((s) => s.name))].join(", "),
    ...[...inputs].map(
      ([name, to], i) => (i ? "       " : "inputs ") + name + " " + at(to).slice(1),
    ),
    ...[...outputs].map((name, i) => (i ? "        " : "outputs ") + name + " { commit }"),
    ...slots.map((s, i) => `${s.name} as p${i}`),
    ...lines.map(({ from, to, cap }) => {
      const limit = cap
        ? ` max ${cap.count}${cap.per ? " per " + on(cap.per) : ""} then -> ${action(cap.after)}`
        : "";
      return `${on(from)} -> ${action(to)}${limit}`;
    }),
  ].join("\n");
}

const commit = Schema.Struct({ commit: Schema.String });
const native = ({ name, events }: Native) =>
  Program.make(name, {
    args: {},
    inputs: { go: Schema.Struct({ notes: Schema.String }).annotate({ actions: [] }) },
    events: Object.fromEntries(
      events.map(([event, final]) => [event, final ? commit.annotate({ final: true }) : commit]),
    ),
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
// Kept by the program itself: two laws may give one name to programs with different events.
const declared = new WeakMap<Native, Program.Declaration>();
export function declarationOf(step: Native) {
  const declaration = declared.get(step) ?? native(step);
  declared.set(step, declaration);
  return declaration;
}
/** How many scripts deep a drawn job goes, itself included. */
export const depthOf = ({ slots }: Draft): number =>
  1 + Math.max(0, ...slots.filter(isDraft).map(depthOf));
/** Every distinct step of a drawn script, itself first and each child after its caller. */
export function stepsOf(draft: Draft) {
  const all = new Map<string, Draft | Native>([[draft.name, draft]]);
  for (const step of all.values())
    if (isDraft(step)) for (const slot of step.slots) all.set(slot.name, slot);
  return [...all.values()];
}

type Library = ReadonlyMap<string, Step>;
interface Script extends Step {
  readonly contract: Inspected;
}
/** The product's own check of one script, with its slots joined to the steps it starts. */
export function read(name: string, source: string, library: Library) {
  const pathOf = (name: string) => "/packs/sample/" + name;
  const programs = new Map(
    [...library].map(([name, { declaration, contract }]) => {
      const choice = { declaration, version: "v1", room: "sample", registration: pathOf(name) };
      return [name, contract ? { ...choice, paths: contract.paths } : choice] as const;
    }),
  );
  const file = { source, name, programs, actors: new Map() };
  return Result.map(
    inspectScript({ ...file, handle: { path: pathOf(name), revision: "v1" } }),
    (contract): Script => ({
      declaration: contract.declaration,
      contract,
      steps: contract.slots.map((slot) => library.get(slot.start.program.text)!),
    }),
  );
}
/** The same for a drawn script and every script inside it, or the first fault. */
export const inspect = (draft: Draft) =>
  Result.gen(function* () {
    const library = new Map<string, Step>();
    const steps = stepsOf(draft);
    // A script two levels down can use a native that its caller's caller also uses, so the natives come first.
    for (const step of steps)
      if (!isDraft(step)) library.set(step.name, { declaration: declarationOf(step), steps: [] });
    for (const step of steps.toReversed())
      if (isDraft(step)) library.set(step.name, yield* read(step.name, textOf(step), library));
    return library.get(draft.name) as Script;
  });

/** Some saved counts for the capped lines of every script in the job, from none left to all of them. */
export function savedOf(draft: Draft, random: () => number) {
  const counts: { path: readonly number[]; line: number; remaining: number }[] = [];
  const visit = ({ lines, slots }: Draft, path: readonly number[]) => {
    for (const [line, { cap }] of lines.entries())
      if (cap && random() < 0.6)
        counts.push({ path, line, remaining: Math.floor(random() * (cap.count + 1)) });
    for (const [i, slot] of slots.entries()) if (isDraft(slot)) visit(slot, [...path, i]);
  };
  visit(draft, []);
  return counts;
}
