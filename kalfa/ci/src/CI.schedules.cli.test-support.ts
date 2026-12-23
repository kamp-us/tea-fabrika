// The command line of the 4526 replay demo, run by Node alone, each run a new process. `node <this file>` prints how to use it.
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";

import fc from "fast-check";

import {
  type Bounds,
  choose,
  everyHistory,
  type HostShape,
  type Plant,
  replay,
  SMALL,
  type Step,
  type Story,
  type Swap,
} from "./CI.schedules.test-support.ts";

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: "string", default: SMALL.host },
    plant: { type: "string", multiple: true, default: [] },
    checks: { type: "string", default: "1" },
    saves: { type: "boolean", default: false },
    reads: { type: "boolean", default: false },
    restarts: { type: "string", default: "1" },
    again: { type: "string", default: "1" },
    losses: { type: "string", default: "1" },
    quits: { type: "string", default: "0" },
    timers: { type: "string", default: "1" },
    "no-late": { type: "boolean", default: false },
    endless: { type: "boolean", default: false },
    close: { type: "boolean", default: false },
    seed: { type: "string", default: "4526" },
    most: { type: "string", default: "Infinity" },
    quiet: { type: "boolean", default: false },
  },
});

const bounds: Bounds = {
  host: flags.host as HostShape,
  checks: flags.checks === "2" ? 2 : 1,
  saves: flags.saves,
  reads: flags.reads,
  restarts: Number(flags.restarts),
  asksAgain: Number(flags.again),
  losses: Number(flags.losses),
  quits: Number(flags.quits),
  timers: Number(flags.timers),
  endings: !flags.endless,
  lateReplies: !flags["no-late"],
  restart: flags.close ? "close" : "kill",
  plants: flags.plant as ReadonlyArray<Plant>,
};

const print = (text: string) => process.stdout.write(`${text}\n`);

const listed = (text = "") => text.split(">").map((each) => each.trim());

const joined = (schedule: ReadonlyArray<string>) => `"${schedule.join(" > ")}"`;

/** One short word for all that could be seen of a history: every step, its legal events and its three views. */
const mark = (steps: ReadonlyArray<Step>) =>
  createHash("sha256").update(JSON.stringify(steps)).digest("hex").slice(0, 16);

const show = (story: Story) => {
  for (const [index, step] of story.steps.entries()) {
    print(`${index + 1}. ${step.event}`);
    if (flags.quiet) continue;
    print(`     could be: ${step.open.join(" | ")}`);
    print(`     caller:   ${step.caller}`);
    print(`     saved:    ${step.saved}`);
    print(`     host:     ${step.host || "(nothing)"}`);
  }
};

const summary = (label: string, story: Story, played: number) => {
  const inside = story.steps.slice(0, played);
  const problems = [...story.problems];
  const wrong = story.settle();
  print(`${label}: real starts of A ${story.begunOf("A")}, of B ${story.begunOf("B")}`);
  print(`  broke a rule: ${problems.join("; ") || "nothing"}`);
  print(`  not right after a fair ending: ${wrong.join("; ") || "nothing"}`);
  print(`  trace mark: ${mark(inside)}`);
};

const [command, ...rest] = positionals;

if (command === "replay") {
  const schedule = listed(rest[0]);
  const story = replay(schedule, bounds);
  show(story);
  print(`legal next: ${story.openEvents().join(" | ") || "nothing, the history is complete"}`);
  summary("replay", story, schedule.length);
} else if (command === "part") {
  const [left, right] = [listed(rest[0]), listed(rest[1])];
  const [one, two] = [replay(left, bounds), replay(right, bounds)];

  for (const view of ["event", "caller", "saved", "host"] as const) {
    const most = Math.max(one.steps.length, two.steps.length);
    const at = Array.from({ length: most }, (_, index) => index).find(
      (index) => one.steps[index]?.[view] !== two.steps[index]?.[view],
    );
    print(`first difference in ${view}: ${at === undefined ? "none" : `step ${at + 1}`}`);

    if (at !== undefined) {
      print(`     first:  ${one.steps[at]?.[view] || "(nothing)"}`);
      print(`     second: ${two.steps[at]?.[view] || "(nothing)"}`);
    }
  }

  // The two can take a different number of steps to the restart, so there they are compared by the event and not by its number.
  const [here, there] = [one, two].map((each) =>
    each.steps.find((step) => step.event === "restart project"),
  );

  if (here !== undefined && there !== undefined) {
    for (const view of ["caller", "saved", "host"] as const) {
      print(
        `at the restart, ${view}: ${here[view] === there[view] ? "the same" : `"${here[view]}" and "${there[view]}"`}`,
      );
    }
  }

  summary("first", one, left.length);
  summary("second", two, right.length);
} else if (command === "every") {
  const from = performance.now();
  const found = new Map<string, { count: number; shortest: ReadonlyArray<string> }>();
  const starts = new Map<number, number>();
  const all = createHash("sha256");
  let longest = 0;
  let choices = 0;
  let widest = 0;
  let stops = 0;
  const keep = (text: string, shown: ReadonlyArray<string>) => {
    const before = found.get(text) ?? { count: 0, shortest: shown };
    found.set(text, {
      count: before.count + 1,
      shortest: shown.length < before.shortest.length ? shown : before.shortest,
    });
  };

  const run = everyHistory(
    bounds,
    ({ schedule, story }) => {
      longest = Math.max(longest, schedule.length);
      starts.set(story.begunOf("A"), (starts.get(story.begunOf("A")) ?? 0) + 1);
      for (const { open } of story.steps) {
        choices += open.length > 1 ? 1 : 0;
        widest = Math.max(widest, open.length);
      }
      all.update(mark(story.steps));
      const problems = story.problems.map((each) => {
        const step = Number(/^step (\d+)/u.exec(each)?.[1]);
        return [each.replace(/^step \d+ \(.*?\): /u, ""), schedule.slice(0, step)] as const;
      });
      for (const [text, shown] of problems) keep(text, shown);
    },
    Number(flags.most),
    ({ schedule, story }) => {
      stops += 1;
      for (const each of story.settle())
        keep(`stopped there, after a fair ending: ${each}`, schedule);
    },
  );

  print(`bounds: ${JSON.stringify(bounds)}`);
  print(
    `${run.whole ? "every" : "CUT SHORT, only the first"} complete histor${run.whole ? "y" : "ies"}: ${run.histories}, ${run.steps} events, longest ${longest}, at most ${widest} legal events at one point, ${choices} points with a choice`,
  );
  print(`stopping points tried, each with a fair ending: ${stops}`);
  print(
    `real starts of A: ${[...starts]
      .toSorted()
      .map(([count, times]) => `${count} in ${times}`)
      .join(", ")}`,
  );
  if (found.size === 0) print("broke a rule: nothing");
  for (const [text, { count, shortest }] of found) {
    print(`broke a rule: ${text}\n  first seen in ${count} places, shortest ${joined(shortest)}`);
  }
  print(
    `mark of all traces: ${all.digest("hex").slice(0, 16)}, ${Math.round((performance.now() - from) / 100) / 10} s`,
  );
} else if (command === "find") {
  // fast-check draws the choices and shrinks them. SAMPLED, not every order.
  const seed = Number(flags.seed);
  const result = fc.check(
    fc.property(
      fc.array(fc.nat({ max: 11 }), { maxLength: 14 }),
      (picks) => choose(picks, bounds).problems.length === 0,
    ),
    { seed, numRuns: 1000 },
  );
  print(`sampled ${result.numRuns} draws, seed ${result.seed}, ${result.numShrinks} shrinks`);
  const picks = result.counterexample?.[0];

  if (picks === undefined) {
    print("no failing order in the sample");
  } else {
    const story = choose(picks, bounds);
    print(
      `fast-check path ${JSON.stringify(result.counterexamplePath)}, picks ${JSON.stringify(picks)}`,
    );
    print(`schedule: ${joined(story.history().schedule)}`);
    summary("found", story, story.steps.length);
  }
} else if (command === "swaps") {
  // Every history again with one fiber let run ahead of its turn, at every point where two or more were ready.
  const from = performance.now();
  let histories = 0;
  let runs = 0;
  let points = 0;
  const other = new Map<string, { count: number; example: string }>();
  const note = (text: string, example: string) =>
    other.set(text, {
      count: (other.get(text)?.count ?? 0) + 1,
      example: other.get(text)?.example ?? example,
    });

  everyHistory(
    bounds,
    ({ schedule, story }) => {
      histories += 1;
      const plain = story.steps.at(-1);
      const widths = [...story.widths];
      points += widths.length;

      for (const [at, width] of widths.entries()) {
        for (let pick = 1; pick < width; pick += 1) {
          runs += 1;
          const swap: Swap = { at, pick };
          const label = `${joined(schedule)} ${JSON.stringify(swap)}`;
          let swapped: Story;

          try {
            swapped = replay(schedule, bounds, [swap]);
          } catch (error) {
            note(
              `the schedule is no longer legal: ${String(error).replace(/step \d+/u, "a step")}`,
              label,
            );
            continue;
          }

          const last = swapped.steps.at(-1);
          for (const view of ["caller", "saved", "host"] as const) {
            if (last?.[view] !== plain?.[view]) note(`${view} differs at the end`, label);
          }
          for (const text of [...swapped.problems, ...swapped.settle()])
            note(`broke a rule: ${text}`, label);
        }
      }
    },
    Number(flags.most),
  );

  print(
    `${histories} histories, ${points} points where more than one fiber could run, ${runs} runs with one fiber out of turn`,
  );
  if (other.size === 0)
    print("every one of them ended with the same three views and broke no rule");
  for (const [text, { count, example }] of other) print(`${count}: ${text}\n  such as ${example}`);
  print(`${Math.round((performance.now() - from) / 100) / 10} s`);
} else {
  print(`node CI.schedules.cli.test-support.ts <command> [limits]

  replay "a > b > c"          play these events in a new world and show each step: what was legal, and what the caller, the record and the host hold
  part "a > b" "a > c"        play two schedules and name the first step where each view differs
  every                       play every legal order within the limits
  find [--seed n]             let fast-check draw orders until one breaks a rule, then shrink it (sampled)
  swaps                       play every order again, once for each fiber that could have run out of turn

limits: --host list|lookup|place  --checks 1|2  --saves  --reads  --restarts n  --again n  --losses n  --quits n  --timers n  --endless  --no-late  --close  --most n
faults: --plant "host forgets the build id" | "host denies having it" | "host claims to have it" | "caller forgets its request id"`);
}
