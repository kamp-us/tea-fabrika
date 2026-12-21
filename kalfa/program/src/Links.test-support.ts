// What the link laws share: made-up programs that link, unlink, signal and die when told, one that traps exits and one that does not, the
// generators of the plan, a plain model of how a pid's end travels along links, with no Effect in it, and the small tools a law reads the
// registry with. The package names no app's words, so every program here is made up.
import { Arbitrary, type Duration, Effect, Option, Schema } from "effect";

import { Process, Program } from "./index.ts";
import {
  between,
  Lab,
  nameOf,
  notesOf,
  pick,
  policyOf,
  registryOf,
  type Bench,
} from "./Process.test-support.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 213901;

type Name = typeof Process.Name.Type;

type Pid = typeof Process.Pid.Type;

type ExitReason = typeof Process.ExitReason.Type;

/** The defect a step dies with when told to. */
class Crash extends Error {
  override readonly name = "Crash";
}

// ---- the messages a node is told

/** Link to the live process of `target`; on the first run of this link only, die after it when `dieOnce`. */
export const LinkTo = Schema.TaggedStruct("link_to", {
  target: Schema.String,
  dieOnce: Schema.Boolean,
});

/** Remove the tie to `pid`. */
export const UnlinkFrom = Schema.TaggedStruct("unlink_from", { pid: Process.Pid });

/** Die, on the first run of the step told this `key` only, so a step run again after a restart lives. */
export const Die = Schema.TaggedStruct("die", { key: Schema.String });

/** Send `signal` to `pid`; on the first run only, die after it when `dieOnce`. */
export const Signal = Schema.TaggedStruct("signal", {
  pid: Process.Pid,
  signal: Process.ExitSignal,
  dieOnce: Schema.Boolean,
});

const Command = Schema.Union([LinkTo, UnlinkFrom, Die, Signal]);

type Command = typeof Command.Type;

type ExitMessage = typeof Process.Exit.Type;

/** What a node is told, and what each one does: every answer and every Exit is noted in the lab under the node's label. */
const act = (message: Command | ExitMessage, label: string) =>
  Effect.gen(function* () {
    const lab = yield* Lab;

    switch (message._tag) {
      case "exit":
        return yield* lab.note(`${label}/exits`, message);
      case "link_to": {
        const runs = yield* lab.tick(`${label}/link:${message.target}`);
        const answer = yield* Process.link(nameOf(message.target));

        yield* lab.note(`${label}/links`, answer);

        if (message.dieOnce && runs === 1) {
          return yield* Effect.die(new Crash("after the link"));
        }

        return;
      }
      case "unlink_from":
        yield* Process.unlink(message.pid);

        return yield* lab.note(`${label}/unlinked`, message.pid);
      case "die":
        if ((yield* lab.tick(`${label}/die:${message.key}`)) === 1) {
          return yield* Effect.die(new Crash("told to"));
        }

        return;
      case "signal": {
        const runs = yield* lab.tick(`${label}/signal`);

        yield* Process.exit(message.pid, message.signal);
        yield* lab.note(`${label}/sent`, runs);

        if (message.dieOnce && runs === 1) {
          return yield* Effect.die(new Crash("after the signal"));
        }

        return;
      }
    }
  });

const NodeArgs = Schema.Struct({ label: Schema.String });

/** A node that does not trap: an untrapped signal or a linked pid's end ends it. */
export const node = Program.make("node", { args: NodeArgs }).pipe(
  Program.inputs(Command, (message, { args }) => act(message, args.label)),
);

/** A node that traps exits, by listing the exit message among its inputs, nested in a union. */
export const trapper = Program.make("trapper", { args: NodeArgs }).pipe(
  Program.inputs(Schema.Union([Command, Process.Exit]), (message, { args }) =>
    act(message, args.label),
  ),
);

/** A node of either kind, supervised or not: a supervised one restarts after a defect of its own, with no wait. */
const programOf = (
  spec: { readonly traps: boolean; readonly supervised: boolean },
  wait: Duration.Input = "0 millis",
) => {
  if (spec.traps) {
    return spec.supervised ? Program.supervise(trapper, { restart: policyOf(3, wait) }) : trapper;
  }

  return spec.supervised ? Program.supervise(node, { restart: policyOf(3, wait) }) : node;
};

/** Starts a node under `label` by the app, with its label as its args, and gives its first pid. */
export const startNode = (
  label: string,
  spec: { readonly traps: boolean; readonly supervised: boolean },
  wait?: Duration.Input,
) =>
  Effect.gen(function* () {
    const process = yield* Process;
    const answer = yield* process.startChild(
      { name: nameOf(label), program: programOf(spec, wait), args: { label } },
      { id: `start:${label}` },
    );

    return answer._tag === "started"
      ? answer.pid
      : yield* Effect.die(new Error(`${label} did not start`));
  });

/** The Exits a node read, in order. */
export const exitsOf = (bench: Bench, label: string): ReadonlyArray<ExitMessage> =>
  notesOf(bench, `${label}/exits`).filter(Schema.is(Process.Exit));

/** How the last pid of a name ended, by the registry: its pid and its exit reason, or none while it lives or never ended. */
export const exitOf = (name: Name) =>
  Effect.flatMap(Process, (process) => {
    const registry = registryOf(process);

    return registry === undefined
      ? Effect.die(new Error("the service has no registry"))
      : Effect.sync(() => {
          const exit = registry.lastExit(name);

          return exit?._tag === "ended"
            ? Option.some({ pid: exit.last, reason: exit.reason })
            : Option.none();
        });
  });

/** Yields until `observe` gives `want`, up to `limit` times, then gives what it saw last: the law compares, so a red run shows both. */
export const settleOn = <A, E, R>(observe: Effect.Effect<A, E, R>, want: A, limit = 2_000) =>
  Effect.gen(function* () {
    let seen = yield* observe;

    for (let tick = 0; tick < limit && JSON.stringify(seen) !== JSON.stringify(want); tick += 1) {
      yield* Effect.yieldNow;
      seen = yield* observe;
    }

    return seen;
  });

// ---- (h): arrivals at a receiver

/** A defect's class, from a small set of names. */
const CLASSES = ["Crash", "Error", "TypeError", "Boom"] as const;

/** (h) Every exit reason, its defect's class from a small set. */
export const reasons: Arbitrary.Arbitrary<ExitReason> = Arbitrary.all({
  reason: Arbitrary.schema(Process.ExitReason),
  named: pick(CLASSES),
}).pipe(
  Arbitrary.map(({ reason, named }) =>
    reason._tag === "defect" ? { _tag: "defect", class: named } : reason,
  ),
);

// ---- (g): link graphs

/** One process of a graph: it traps or not, it is supervised or not. */
interface Spec {
  readonly traps: boolean;
  readonly supervised: boolean;
}

/** The first end of a graph: a step of one process dies, the app sends it `kill` or `shutdown`, or the app ends it. */
const FIRST_ENDS = ["die", "kill", "shutdown", "terminate"] as const;

type FirstEnd = (typeof FIRST_ENDS)[number];

/** A drawn graph: 2 to 5 processes, 0 to 8 links made from either end, repeats and self-links among them, then one first end. */
interface Graph {
  readonly nodes: ReadonlyArray<Spec>;
  readonly links: ReadonlyArray<readonly [number, number]>;
  readonly end: FirstEnd;
  readonly at: number;
}

/** (g) A link graph. */
export const graphs: Arbitrary.Arbitrary<Graph> = Arbitrary.all({
  nodes: Arbitrary.array(
    Arbitrary.all({ traps: pick([true, false]), supervised: pick([true, false]) }),
    {
      minLength: 2,
      maxLength: 5,
    },
  ),
  links: Arbitrary.array(Arbitrary.all({ from: between(0, 4), to: between(0, 4) }), {
    maxLength: 8,
  }),
  end: pick(FIRST_ENDS),
  at: between(0, 4),
}).pipe(
  Arbitrary.map(({ nodes, links, end, at }) => ({
    nodes,
    links: links.map(({ from, to }) => [from % nodes.length, to % nodes.length] as const),
    end,
    at: at % nodes.length,
  })),
);

/** The label of the graph's process `index`. */
export const labelOf = (index: number): string => `g:${index}`;

/** How a process of a graph is after the first end: live on its first pid, live again on a new pid, or ended with a reason. */
type After =
  | { readonly _tag: "live" }
  | { readonly _tag: "restarted" }
  | { readonly _tag: "ended"; readonly reason: ExitReason };

/** One Exit a process read: the process it came from, by index, or the app, and its reason. */
interface Read {
  readonly from: number | "app";
  readonly reason: ExitReason;
}

/** What the model says of a graph: each process after the end, and the Exits each read, sorted, since only one pair's signals keep order. */
interface Seen {
  readonly after: ReadonlyArray<After>;
  readonly read: ReadonlyArray<ReadonlyArray<Read>>;
}

/** Sorts what one process read, by where it came from, then by its reason. */
const sortReads = (reads: ReadonlyArray<Read>): ReadonlyArray<Read> =>
  reads.toSorted((one, two) =>
    JSON.stringify([one.from, one.reason]).localeCompare(JSON.stringify([two.from, two.reason])),
  );

const DEFECT: ExitReason = { _tag: "defect", class: "Crash" };

/**
 * The plain model of links: a link ties two processes both ways, once; a pid that ends tells each partner and unties it; a partner that traps
 * reads an Exit and lives; one that does not ends with the same reason, unless it is `normal`, and tells its own partners in turn. `kill`
 * ends even a process that traps, as `killed`; an untrapped `shutdown` ends it as `shutdown`; a supervised process ended from outside does
 * not restart; one that died of its own defect restarts, untied.
 */
export const model = (graph: Graph): Seen => {
  const count = graph.nodes.length;
  const after: Array<After> = graph.nodes.map(() => ({ _tag: "live" }));
  const read: Array<Array<Read>> = graph.nodes.map(() => []);
  const ties = new Set<string>();
  const key = (one: number, two: number) => (one < two ? `${one}-${two}` : `${two}-${one}`);

  for (const [from, to] of graph.links) {
    if (from !== to) {
      ties.add(key(from, to));
    }
  }

  const ended: Array<readonly [number, ExitReason]> = [];
  const x = graph.at;
  const spec = graph.nodes[x] ?? { traps: false, supervised: false };

  switch (graph.end) {
    case "die":
      after[x] = spec.supervised ? { _tag: "restarted" } : { _tag: "ended", reason: DEFECT };
      ended.push([x, DEFECT]);
      break;
    case "kill":
      after[x] = { _tag: "ended", reason: { _tag: "killed" } };
      ended.push([x, { _tag: "killed" }]);
      break;
    case "shutdown":
      if (spec.traps) {
        read[x]?.push({ from: "app", reason: { _tag: "shutdown" } });
      } else {
        after[x] = { _tag: "ended", reason: { _tag: "shutdown" } };
        ended.push([x, { _tag: "shutdown" }]);
      }
      break;
    case "terminate":
      if (spec.traps) {
        read[x]?.push({ from: "app", reason: { _tag: "shutdown" } });
      }

      after[x] = { _tag: "ended", reason: { _tag: "shutdown" } };
      ended.push([x, { _tag: "shutdown" }]);
      break;
  }

  for (let next = ended.shift(); next !== undefined; next = ended.shift()) {
    const [gone, reason] = next;

    for (let partner = 0; partner < count; partner += 1) {
      if (!ties.delete(key(gone, partner))) {
        continue;
      }

      if (graph.nodes[partner]?.traps === true) {
        read[partner]?.push({ from: gone, reason });
      } else if (reason._tag !== "normal") {
        after[partner] = { _tag: "ended", reason };
        ended.push([partner, reason]);
      }
    }
  }

  return { after, read: read.map(sortReads) };
};

/** What a graph's run shows, in the model's terms, from the pids each process had before the end. */
export const observe = (bench: Bench, graph: Graph, before: ReadonlyArray<Pid>) =>
  Effect.gen(function* () {
    const after: Array<After> = [];
    const read: Array<ReadonlyArray<Read>> = [];

    for (const [index] of graph.nodes.entries()) {
      const name = nameOf(labelOf(index));
      const live = yield* Effect.flatMap(Process, (process) => process.whereis(name));

      if (Option.isSome(live)) {
        after.push(live.value.pid === before[index] ? { _tag: "live" } : { _tag: "restarted" });
      } else {
        const exit = yield* exitOf(name);

        after.push(
          Option.isSome(exit)
            ? { _tag: "ended", reason: exit.value.reason }
            : { _tag: "ended", reason: { _tag: "normal" } },
        );
      }

      read.push(
        sortReads(
          exitsOf(bench, labelOf(index)).map((exit) => ({
            from: exit.pid === undefined ? "app" : before.indexOf(exit.pid),
            reason: exit.reason,
          })),
        ),
      );
    }

    return { after, read } satisfies Seen;
  });

// ---- (i), (j), (k), (l): targets, callers and input schemas

/** (i) What a link names: a name never started, one ended, one owed a restart, one still in its init, one live. */
export const LINK_TARGETS = ["never", "ended", "restarting", "starting", "live"] as const;

/** (j) Where a signal goes: a pid that ended, the old pid of a name live again, a pid never minted, the live pid. */
export const EXIT_TARGETS = ["ended", "old", "never", "live"] as const;

/** (k) Who links: a step of a live process, a step run again while a restarted life boots, a step of a raw run call. */
export const LINK_CALLERS = ["live", "boot", "raw"] as const;

/** (l) What a program lists: the exit message alone, in a union, in a union of a union, a copy built apart, no inputs. */
export const SCHEMA_KINDS = ["alone", "union", "nested", "copy", "none"] as const;

type SchemaKind = (typeof SCHEMA_KINDS)[number];

/** The exit message built apart, with the same tag and fields: it fits every Exit, and is not the one the package exports. */
const ExitCopy = Schema.TaggedStruct("exit", {
  pid: Schema.optionalKey(Process.Pid),
  reason: Process.ExitReason,
});

/** Something else a program may read. */
const Other = Schema.TaggedStruct("other", {});

/**
 * A supervised program that lists its input as `kind` says: its step notes each Exit under its label, and dies on the first one, so a step run
 * again reads it from the journal.
 */
export const listing = (kind: SchemaKind, label: string) => {
  const step = (message: { readonly _tag: string }) =>
    Effect.gen(function* () {
      const lab = yield* Lab;

      if (message._tag !== "exit") {
        return;
      }

      yield* lab.note(`${label}/exits`, message);

      if ((yield* lab.tick(`${label}/exit-runs`)) === 1) {
        return yield* Effect.die(new Crash("on the first Exit"));
      }
    });
  const restart = { restart: policyOf(3) };

  switch (kind) {
    case "alone":
      return Program.supervise(
        Program.make("listing").pipe(Program.inputs(Process.Exit, step)),
        restart,
      );
    case "union":
      return Program.supervise(
        Program.make("listing").pipe(Program.inputs(Schema.Union([Other, Process.Exit]), step)),
        restart,
      );
    case "nested":
      return Program.supervise(
        Program.make("listing").pipe(
          Program.inputs(Schema.Union([Schema.Union([Other, Process.Exit]), Other]), step),
        ),
        restart,
      );
    case "copy":
      return Program.supervise(
        Program.make("listing").pipe(Program.inputs(Schema.Union([Other, ExitCopy]), step)),
        restart,
      );
    case "none":
      return Program.supervise(Program.make("listing"), restart);
  }
};

/** Whether a kind lists the exit message itself. */
export const listsExit = (kind: SchemaKind): boolean =>
  kind === "alone" || kind === "union" || kind === "nested";
