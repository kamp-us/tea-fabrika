import { afterAll, expect, it } from "@effect/vitest";
import { checkPaths, type Fault } from "@kalfa/fabsh";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Result } from "effect";

import {
  declarationOf,
  depthOf,
  draw,
  type Draft,
  inspect,
  mostRounds,
  play,
  randomFrom,
  read,
  resultsOf,
  savedOf,
  stepsOf,
  textOf,
} from "./ScriptRounds.test-support.ts";
import { runOf } from "./ScriptRun.test-support.ts";
import { draws } from "./Tree.test-support.ts";

// Only a guard against a test that hangs. At full depth the longest row takes about two minutes.
const slow = runsFor({ fast: 120_000, full: 360_000 });
const times = runsFor({ fast: 3, full: 18 });

/** `count` jobs drawn from one to `levels` levels, keeping only those of the real `depths`. */
function* cases(
  seed: number,
  count: number,
  levels: number,
  questions: boolean,
  depths: readonly number[],
) {
  let kept = 0;
  for (let i = 0; kept < count; i++) {
    const random = randomFrom(seed * 1_000_003 + i * 7919);
    const draft = draw(random, levels, questions);
    if (!depths.includes(depthOf(draft))) continue;
    kept++;
    yield { random, draft };
  }
}
// Every script of a job, so a failure can be read and run again as it stands.
const show = (draft: Draft) =>
  stepsOf(draft)
    .map((step) => ("lines" in step ? "# " + step.name + "\n" + textOf(step) : "# " + step.name))
    .join("\n");

/**
 * What a law saw, by the real depth of each job, so no depth goes missing in silence. The checker may refuse a drawn job for
 * a loop, or for two lines that cannot both hold, and it then names the other line. Any other refusal is a fault in the draw
 * or in the checker, and fails the law.
 */
function tallyOf(depths: readonly number[]) {
  const seen = new Map(depths.map((depth) => [depth, { checked: 0, skipped: 0 }]));
  const refused: Record<string, number> = {};
  const kept = <A>(result: Result.Result<A, Fault>, draft: Draft, what = "") => {
    if (Result.isSuccess(result)) return result.success;
    const { code, related } = result.failure;
    const known = related.length > 0 && (code === "cycle" || code === "contract");
    expect(known, JSON.stringify({ fault: result.failure, script: show(draft) }, null, 1)).toBe(
      true,
    );
    refused[what + code] = (refused[what + code] ?? 0) + 1;
    return undefined;
  };
  const print = (law: string) =>
    process.stdout.write(
      law + " " + JSON.stringify({ depths: Object.fromEntries(seen), refused }) + "\n",
    );
  return {
    kept,
    inspect: (draft: Draft) => kept(inspect(draft), draft),
    add: (draft: Draft, key: "checked" | "skipped") => seen.get(depthOf(draft))![key]++,
    print,
    done: (law: string, floor: number) => {
      print(law);
      for (const [depth, { checked }] of seen)
        expect(checked, "checked at depth " + depth).toBeGreaterThan(floor);
    },
  };
}

/**
 * Bounds of the draw: one to three levels, one or two calls a script (a second may be the same child again), one to seven
 * lines, caps of 1 to 3, own and foreign refills, notices beside endings in any line order, and saved counts from none to all.
 * The truth is the most sends over every order of native events, taken through the runner's own `select`. A job with more
 * than `states` states is skipped and counted, at most one in `skips`. `unknown` is the most jobs in a thousand with a finite
 * truth that may print no number. Measured over six seed sets: 0 to 2, 0 to 2, 8 to 23, 8 to 24 and 81 to 145 in a thousand,
 * in the order of the rows, and no wrong total.
 *
 * The last row is new, because the row before it was called three levels and held none: each three-level job failed to read
 * and was dropped. Its limit sits just above what twelve seed sets gave, 77 to 145 in a thousand of 208 to 255 finite totals
 * a set. 88 to 133 of the 600 jobs in a set had too many states.
 */
it.each([
  {
    jobs: "one level",
    depths: [1],
    seed: 1,
    questions: false,
    count: 500,
    states: 8000,
    unknown: 5,
  },
  {
    jobs: "one level",
    depths: [1],
    seed: 1,
    questions: true,
    count: 500,
    states: 8000,
    unknown: 10,
  },
  {
    jobs: "up to two levels",
    depths: [1, 2],
    seed: 2,
    questions: false,
    count: 350,
    states: 3000,
    unknown: 30,
  },
  {
    jobs: "one or two of a three-level draw",
    levels: 3,
    depths: [1, 2],
    seed: 3,
    questions: false,
    count: 200,
    states: 2000,
    unknown: 60,
  },
  {
    jobs: "three levels",
    depths: [3],
    seed: 4,
    questions: false,
    count: 200,
    states: 2000,
    unknown: 150,
    skips: 4,
  },
])(
  "F6 a printed total is the most sends the runner's own choices record ($jobs, questions $questions)",
  ({
    jobs,
    depths,
    levels = Math.max(...depths),
    seed,
    questions,
    count,
    states,
    unknown,
    skips = 10,
  }) => {
    const wrong: unknown[] = [];
    let finite = 0;
    let unproved = 0;
    let saved = 0;
    const tally = tallyOf(depths);
    let skipped = 0;
    let drawn = 0;
    const floor = (count * times) / 4;
    // Many drawn jobs have no finite total. Draw on until enough of them do, so no seed decides how much this law sees.
    for (const { random, draft } of cases(seed, 4 * count * times, levels, questions, depths)) {
      if (drawn >= count * times && finite > floor) break;
      drawn++;
      const step = tally.inspect(draft);
      if (!step) continue;
      const { contract } = step;
      const counts = random() < 0.5 ? savedOf(draft, random) : [];
      const checked = counts.length
        ? tally.kept(checkPaths(contract.paths, { counts }), draft, "saved counts: ")
        : contract;
      if (!checked) continue;
      const { worstCase } = checked;
      const truth = mostRounds(step, counts, states);
      tally.add(draft, truth === undefined ? "skipped" : "checked");
      if (truth === undefined) {
        skipped++;
        continue;
      }
      if (counts.length) saved++;
      if (truth !== Infinity) finite++;
      if (worstCase._tag === "known" ? worstCase.rounds !== truth : false)
        wrong.push({ script: show(draft), counts, printed: worstCase, truth });
      if (worstCase._tag === "unknown" && truth !== Infinity) unproved++;
    }
    tally.done(
      "totals " + JSON.stringify({ jobs, questions, drawn, finite, saved, unproved }),
      floor,
    );
    expect(wrong.length, JSON.stringify(wrong[0], null, 1)).toBe(0);
    expect(finite).toBeGreaterThan(floor);
    expect(saved).toBeGreaterThan(floor / 2);
    expect(skipped).toBeLessThan(drawn / skips);
    expect((1000 * unproved) / finite).toBeLessThanOrEqual(unknown);
  },
  slow,
);

/**
 * The same draw with one public input named `fix`, checked against every order the runner allows. An input whose orders need
 * more than `states` states is left out. Job n of a row
 * is drawn from the row's `seed` * 1,000,003 + n * 7,919. Those seeds are fixed, so every machine draws the same jobs, and
 * full depth only adds more after them.
 *
 * On other seeds the check does accept dead fixes. At one and two levels 10 of 87,850 accepted were dead. At three levels
 * one measurement found 8 of 2,845 and another 8 of about 4,730, both small samples. So a green row does not say that an
 * accepted fix always works. https://github.com/kamp-us/tea-fabrika/issues/4183 will close this gap. No refused fix was
 * reachable.
 */
it.each([
  { jobs: "one level", depths: [1], seed: 11, count: 350, states: 4000 },
  { jobs: "up to two levels", depths: [1, 2], seed: 12, count: 400, states: 2500 },
  {
    jobs: "one or two of a three-level draw",
    levels: 3,
    depths: [1, 2],
    seed: 13,
    count: 200,
    states: 1500,
  },
  { jobs: "three levels", depths: [3], seed: 14, count: 200, states: 1500 },
])(
  "F1 no fix that some order reaches is refused, and on these fixed draws every accepted fix is reached ($jobs)",
  ({ jobs, depths, levels = Math.max(...depths), seed, count, states }) => {
    const wrong: unknown[] = [];
    let accepted = 0;
    let refused = 0;
    const tally = tallyOf(depths);
    for (const { draft } of cases(seed, count * times, levels, false, depths)) {
      const step = tally.inspect(draft);
      if (!step) continue;
      const { events, outputs } = step.declaration;
      for (const input of draft.inputs.keys()) {
        const results = resultsOf(step, input, states);
        tally.add(draft, results ? "checked" : "skipped");
        if (!results) continue;
        const inputs = new Map(
          [...draft.inputs].map(([name, to]) => [name === input ? "fix" : name, to]),
        );
        const named = inspect({ ...draft, inputs });
        const outs = Object.keys(outputs);
        const builder = Object.hasOwn(events, "pushed") || !outs.length;
        const reached = builder
          ? results.live.has("pushed") && !outs.includes("pushed")
          : outs.some((out) => results.reached.has(out));
        if (Result.isSuccess(named)) accepted++;
        else {
          expect(named.failure.code).toBe("fix");
          refused++;
        }
        if (Result.isSuccess(named) !== reached)
          wrong.push({ script: show({ ...draft, inputs }), reached });
      }
    }
    tally.done("fixes " + JSON.stringify({ jobs, accepted, refused }), (count * times) / 4);
    expect(wrong.length, JSON.stringify(wrong[0], null, 1)).toBe(0);
    expect(accepted).toBeGreaterThan(count / 7);
    expect(refused).toBeGreaterThan(count / 7);
  },
  slow,
);

/**
 * The laws above count with the runner's own `select`, over a small model of who hears what and when. This one runs drawn jobs
 * whole on the memory runner and holds the model to it: every choice, count, send, notice and ending, in order. Each run takes
 * one job of each depth.
 */
const runs = tallyOf([1, 2, 3]);
afterAll(() => runs.print("memory runner"));
it.effect.prop(
  "F6 the memory runner saves the same turns, counts, sends and endings as the traces above",
  draws,
  (draw_) =>
    Effect.gen(function* () {
      const taken = new Set<number>();
      for (const { random, draft } of cases(draw_.id, 100, 3, false, [1, 2, 3])) {
        const depth = depthOf(draft);
        const step = taken.has(depth) ? undefined : runs.inspect(draft);
        if (!step) continue;
        const { said, rounds } = play(step, random, 5);
        if (said.reduce((n, { turns }) => n + turns.length, 0) < 4) continue;
        const run = yield* runOf(draw_, draft, said);
        expect(run.turns, show(draft)).toEqual(
          said.flatMap(({ turns }) =>
            turns.map(({ path, turn: { item, counts, rounds, published, sends } }) => ({
              path,
              turn: { item, counts, rounds, published, sends: sends.length },
            })),
          ),
        );
        expect(run.rounds, show(draft)).toBe(rounds);
        const { worstCase } = step.contract;
        if (worstCase._tag === "known") expect(rounds).toBeLessThanOrEqual(worstCase.rounds);
        runs.add(draft, "checked");
        if (taken.add(depth).size === 3) return;
      }
      return yield* Effect.die("too few drawn jobs took a turn");
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) }, timeout: slow },
);

const natives = new Map(
  [
    { name: "editor", events: [["edited", false]] as const },
    {
      name: "author",
      events: [
        ["edited", false],
        ["stuck", false],
      ] as const,
    },
    {
      name: "rival",
      events: [
        ["sent", true],
        ["closed", true],
      ] as const,
    },
    {
      name: "native",
      events: [
        ["step", false],
        ["fin", true],
      ] as const,
    },
    { name: "sink", events: [] },
  ].map((step) => [step.name, { declaration: declarationOf(step), steps: [] }] as const),
);
const record = "@s.go { notes: commit }";
/** Read short scripts in order, each one able to use those before it. The last is the job. */
function job(...sources: readonly (readonly [name: string, source: string])[]) {
  const library = new Map<string, Parameters<typeof mostRounds>[0]>(natives);
  let last: ReturnType<typeof read> | undefined;
  for (const [name, source] of sources) {
    last = read(name, source, library);
    if (Result.isSuccess(last)) library.set(name, last.success);
  }
  return last!;
}
type Known = {
  readonly name: string;
  readonly rounds: number;
  readonly job: ReturnType<typeof read>;
  readonly saved?: readonly number[];
};
const parent = (use: string, lines: string, more = "") => `from . use ${use}, sink
inputs go c.go
${more}${use} as c
sink as s
${lines}`;
const child = (native: string, outputs: string, lines: string) => `from . use ${native}, sink
inputs go a.go
${outputs ? "outputs " + outputs + " { commit }\n" : ""}${native} as a
sink as s
${lines}`;
const capped = (event: string, count = 1) => `@c: ${event} -> ${record} max ${count} then -> seen`;
const wrap = child("kid", "closed", "@a: notice -> notice\n@a: closed -> closed!");
const beside = child("editor", "closed", "@a: edited -> notice\n@a: edited -> closed!");
const below = child("editor", "closed", "@a: edited -> closed!\n@a: edited -> notice");
const both = [capped("notice"), capped("closed")].join("\n");

// One turn of this child fills its caller's line and then spends from it. So no stretch of such turns repeats by itself.
const refilling = (lines: string) => [
  ["kid", child("editor", "closed", lines)] as const,
  [
    "top",
    parent(
      "kid",
      `@c: x -> ${record} max 2 per @c: y then -> seen\n@c: closed -> seen\n@c: y -> seen`,
    ),
  ] as const,
];
const exact: readonly Known[] = [
  {
    name: "a line spent, filled and spent again in each turn",
    rounds: 11,
    job: job(
      ...refilling(
        `@a: edited -> ${record} max 3 then -> closed!\n@a: edited -> x\n@a: edited -> y\n@a: edited -> x`,
      ),
    ),
  },
  {
    name: "a notice and the ending of one turn",
    rounds: 2,
    job: job(["kid", beside], ["top", parent("kid", both)]),
  },
  {
    name: "the same with the ending written first",
    rounds: 2,
    job: job(["kid", below], ["top", parent("kid", both)]),
  },
  {
    name: "the same through one wrapper",
    rounds: 2,
    job: job(["kid", beside], ["wrap", wrap], ["top", parent("wrap", both)]),
  },
  {
    name: "three lines on each event of one turn",
    rounds: 6,
    job: job(["kid", beside], ["top", parent("kid", [both, both, both].join("\n"))]),
  },
  {
    name: "a child's own send beside the notice its caller counts",
    rounds: 2,
    job: job(
      [
        "kid",
        child(
          "editor",
          "closed",
          `@a: edited -> notice\n@a: edited -> closed!\n@a: edited -> ${record} max 1 then -> x`,
        ),
      ],
      ["top", parent("kid", [capped("notice"), "@c: closed -> seen", "@c: x -> seen"].join("\n"))],
    ),
  },
  {
    name: "rival answers told as a notice and an ending",
    rounds: 1,
    job: job(
      ["kid", child("rival", "closed", "@a: sent -> notice\n@a: closed -> closed!")],
      ["top", parent("kid", both)],
    ),
  },
  {
    name: "rival answers of one shared child",
    rounds: 1,
    job: job(["top", parent("rival", [capped("sent"), capped("closed")].join("\n"))]),
  },
  {
    name: "the same answers of two separate children",
    rounds: 2,
    job: job([
      "top",
      `from . use rival, sink
inputs go c.go
       other d.go
rival as c
rival as d
sink as s
${capped("sent")}
@c: closed -> seen
@d: closed -> ${record} max 1 then -> seen
@d: sent -> seen`,
    ]),
  },
  ...(
    [
      [0, 0, 1],
      [0, 1, 2],
      [1, 0, 2],
      [1, 1, 3],
    ] as const
  ).flatMap(([a, b, rounds]) => {
    const refills = (use: string) =>
      `from . use ${use}, editor, sink
inputs go c.go
       edit e.go
${use} as c
editor as e
sink as s
@e: edited -> ${record} max 1 per @c: sent then -> seen
@e: edited -> ${record} max 1 per @c: closed then -> seen
@c: sent -> seen
@c: closed -> seen`;
    const relay = child("rival", "", "@a: sent -> sent\n@a: closed -> closed");
    const name = `one rival answer refills one of two caps saved at ${a} and ${b}`;
    return [
      { name, rounds, saved: [a, b], job: job(["top", refills("rival")]) },
      {
        name: name + ", wrapped",
        rounds,
        saved: [a, b],
        job: job(["relay", relay], ["top", refills("relay")]),
      },
    ];
  }),
  // The turn that asks still makes the sends of its other lines, and the count stops there, as at an ending.
  ...(
    [
      [
        "an event that always asks",
        1,
        `@c: edited -> ? -> @c.go\n@c: edited -> ${record} max 3 then -> seen\n@o: edited -> seen`,
      ],
      [
        "an event that always asks cannot refill another line",
        2,
        `@c: edited -> ? -> @c.go\n@o: edited -> ${record} max 2 per @c: edited then -> seen`,
      ],
      [
        "an event that asks once its cap is spent",
        4,
        `@c: edited -> seen max 3 then -> ? -> @c.go\n@c: edited -> ${record} max 9 then -> seen\n@o: edited -> seen`,
      ],
      [
        "an event that asks until its cap is spent",
        1,
        `@c: edited -> ? -> @c.go max 1 then -> seen\n@c: edited -> ${record} max 9 then -> seen\n@o: edited -> seen`,
      ],
    ] as const
  ).map(([name, rounds, lines]) => ({
    name,
    rounds,
    job: job([
      "top",
      `from . use editor, sink\ninputs go c.go\n       other o.go\neditor as c\neditor as o\nsink as s\n${lines}`,
    ]),
  })),
  {
    name: "a question in one child beside an ending from another",
    rounds: 2,
    job: job(
      [
        "kid",
        `from . use native, sink
inputs go a.go
       other b.go
outputs closed { commit }
native as a
native as b
sink as s
@a: fin -> x max 2 per @a: fin then -> @b.go { notes: commit }
@a: step -> ? -> @b.go
@b: step -> closed!
@b: fin -> ${record} max 2 then -> ${record}`,
      ],
      [
        "top",
        parent(
          "kid",
          `@c: x -> ${record} max 2 then -> @c.go { notes: commit }\n@c: closed -> ${record} max 3 then -> x`,
          "       other c.other\n",
        ),
      ],
    ),
  },
  {
    name: "a chain of refills that ends in a line heard once",
    rounds: 6,
    job: job([
      "top",
      `from . use native, author, sink
inputs go a.go
       other b.go
outputs closed { commit }
        done { commit }
native as a
author as b
sink as s
@a: step -> ${record} max 2 then -> closed!
@b: stuck -> closed!
@b: edited -> ${record} max 1 per @a: step then -> x
@a: step -> x
@a: fin -> ${record} max 1 per @b: edited then -> done!`,
    ]),
  },
  {
    name: "a last send in one child, then an ending from another",
    rounds: 2,
    job: job(
      [
        "kid",
        `from . use rival, sink
inputs go a.go
       later b.go
outputs closed { commit }
        other { commit }
rival as a
rival as b
sink as s
@a: sent -> ${record} max 2 per @a: sent then -> ${record}
@a: closed -> closed!
@b: sent -> ${record} max 3 then -> other!
@b: closed -> other!`,
      ],
      [
        "top",
        parent(
          "kid",
          `@c: other -> ${record} max 2 per @c: other then -> other!
@c: closed -> ${record} max 2 then -> closed!
@c: other -> other!`,
          "outputs closed { commit }\n        other { commit }\n",
        ),
      ],
    ),
  },
  {
    name: "a refill taken before each spare send of a line that can end the job",
    rounds: 7,
    job: job([
      "top",
      `from . use editor, sink
inputs go a.go
       other b.go
outputs z { commit }
editor as a
editor as b
sink as s
@a: edited -> ${record} max 1 per @b: edited then -> ${record}
@b: edited -> x
@a: edited -> ${record} max 3 then -> z!`,
    ]),
  },
  ...([12, 13] as const).map((rounds) => ({
    name: `a landing flow of ${rounds} rounds`,
    rounds,
    job: job([
      "land",
      `from . use author, native
inputs fix writer.go
       check ci.go
       review checks.go
       merge queue.go
outputs done { commit }
author as writer
author as ci
author as checks
native as queue
@writer: edited -> @ci.go { notes: commit }
@writer: stuck -> ${rounds === 13 ? "@writer.go { notes: commit } max 1 then -> " : ""}? -> @writer.go
@ci: edited -> @checks.go { notes: commit }
@ci: stuck -> @writer.go { notes: commit } max 3 per @checks: stuck then -> ? -> @writer.go
@checks: edited -> @queue.go { notes: commit }
@checks: stuck -> @writer.go { notes: commit } max 2 then -> ? -> @writer.go
@queue: step -> @writer.go { notes: commit } max 1 then -> ? -> @writer.go
@queue: fin -> done!`,
    ]),
  })),
];

it("F6 every exact example prints its number, and it is the runner's own", () => {
  for (const { name, rounds, job, saved } of exact) {
    const step = Result.getOrThrowWith(
      job,
      (fault) => new Error(name + ": " + JSON.stringify(fault)),
    );
    const counts = saved?.map((remaining, line) => ({ path: [], line, remaining })) ?? [];
    const { worstCase } = Result.getOrThrow(checkPaths(step.contract.paths, { counts }));
    expect.soft(mostRounds(step, counts), name).toBe(rounds);
    expect.soft(worstCase, name).toEqual({ _tag: "known", rounds });
  }
});

/** One child for each capped line, and each line refilled by the next child. The truth is a polynomial in the counts. */
function nested(counts: readonly number[], refill: (i: number) => number | undefined) {
  const uses = counts.map((_, i) => `editor as e${i}`);
  const source = counts.map((count, i) => {
    const per = refill(i);
    const again = per === undefined ? "" : ` per @e${per}: edited`;
    return `@e${i}: edited -> ${record} max ${count}${again} then -> z!`;
  });
  return job([
    "top",
    ["from . use editor, sink", "outputs z { commit }", ...uses, "sink as s", ...source].join("\n"),
  ]);
}
it("F6 huge, coprime and nested counts answer at once, or stay unknown past the safe limit", () => {
  // No count here divides another, so no stretch of one line ends together with a stretch of another.
  const [a, b, c, d] = [94_906_249, 94_906_207, 7919, 104_729];
  const largest = Number.MAX_SAFE_INTEGER;
  const rows = [
    // One line on its own, then two that share no refill.
    { counts: [largest], per: [], rounds: largest },
    { counts: [largest - a, a], per: [], rounds: largest },
    { counts: [largest, a], per: [], rounds: undefined },
    // The second child refills the first line on each of its own sends, and once more as it ends the job.
    { counts: [a, c], per: [1], rounds: a + c + a * c },
    { counts: [c, a], per: [1], rounds: a + c + a * c },
    // A refill of a refill, beside a line of its own.
    { counts: [c, d, 97], per: [1, 2], rounds: 97 + (d + 97 * d) * (1 + c) + c },
    { counts: [c, d, 97, a], per: [1, 2], rounds: 97 + (d + 97 * d) * (1 + c) + c + a },
    { counts: [a, b], per: [1], rounds: a + b + a * b },
    { counts: [2 * a, b], per: [1], rounds: undefined },
  ];
  for (const { counts, per, rounds } of rows) {
    const started = performance.now();
    const step = Result.getOrThrow(nested(counts, (i) => per[i]));
    const took = performance.now() - started;
    const small = nested(
      counts.map((_, i) => 2 + i),
      (i) => per[i],
    );
    const step2 = Result.getOrThrow(small);
    expect.soft(step2.contract.worstCase).toEqual({ _tag: "known", rounds: mostRounds(step2) });
    const total = rounds === undefined ? { _tag: "unknown" } : { _tag: "known", rounds };
    expect.soft(step.contract.worstCase, JSON.stringify(counts)).toEqual(total);
    // Measured: under 20 ms each. A walk of single turns would take years.
    expect.soft(took, JSON.stringify(counts)).toBeLessThan(2000);
  }
});

const higher: readonly Known[] = [
  {
    name: "a capped send beside a question on one event",
    rounds: 1,
    job: job([
      "top",
      `from . use editor, sink
inputs go a.go
editor as a
sink as s
@a: edited -> ${record} max 3 then -> x
@a: edited -> ? -> @a.go`,
    ]),
  },
  {
    name: "a refill by a child that has already ended",
    rounds: 2,
    job: job([
      "top",
      parent(
        "native",
        `@c: step -> x max 1 per @c: fin then -> z!
@c: step -> ${record} max 1 per @c: step then -> x
@c: fin -> x`,
        "outputs z { commit }\n",
      ),
    ]),
  },
  {
    name: "a notice that ends the caller before the counted one",
    rounds: 1,
    job: job(
      ["kid", child("editor", "", `@a: edited -> ${record} max 1 then -> x\n@a: edited -> y`)],
      ["top", parent("kid", `@c: y -> z!\n${capped("x")}`, "outputs z { commit }\n")],
    ),
  },
];
it("F6 a total nobody can prove is unknown, never above what runs", () => {
  for (const { name, rounds, job } of higher) {
    const step = Result.getOrThrowWith(
      job,
      (fault) => new Error(name + ": " + JSON.stringify(fault)),
    );
    expect.soft(mostRounds(step), name).toBe(rounds);
    const { worstCase } = step.contract;
    if (worstCase._tag === "known") expect.soft(worstCase.rounds, name).toBe(rounds);
  }
});

it("F1 a fix whose push always follows an ending of its caller is refused", () => {
  const land = `from . use kid
inputs fix b.fix
outputs done { commit }
        stopped {}
kid as b
@b: notice -> stopped!
@b: pushed -> done!
@b: stuck -> stopped!`;
  const builder = (...lines: readonly string[]) =>
    ["from . use author\ninputs fix a.go\nauthor as a", ...lines, "@a: stuck -> stuck"].join("\n");
  const once = "@a: edited -> notice max 1 then -> pushed";
  const late = "@a: edited -> notice\n@a: edited -> pushed";
  const early = "@a: edited -> pushed\n@a: edited -> notice";
  for (const [lines, reached] of [
    [once, false],
    [late, false],
    [early, true],
  ] as const) {
    const kid = ["kid", builder(lines)] as const;
    const result = job(kid, ["land", land]);
    if (reached) expect(Result.isSuccess(result), lines).toBe(true);
    else expect(Result.isFailure(result) && result.failure.code, lines).toBe("fix");
    // The same flow under another input name has no promise to keep. The runner's own turns say what it reaches.
    const open = Result.getOrThrow(job(kid, ["land", land.replace("inputs fix", "inputs go")]));
    expect(resultsOf(open, "go")!.reached.has("done"), lines).toBe(reached);
  }
});

it("F1 a cap that its own spender keeps refilling never reaches the fallback a fix needs", () => {
  // Each of the first turns of `@b` says both events, so `more` refills the cap that `told` spends. Two more `told` follow,
  // then the child ends. The third one, which would answer, never comes.
  const told = (cap: number) =>
    job(
      [
        "kid",
        `from . use author, sink
inputs go b.go
outputs closed { commit }
author as b
sink as s
@b: edited -> told max ${cap} then -> closed!
@b: edited -> more max 1 per @b: stuck then -> ${record}
@b: stuck -> ${record}`,
      ],
      [
        "top",
        `from . use kid, sink
inputs fix c.go
outputs done { commit }
kid as c
sink as s
@c: more -> seen
@c: told -> ${record} max 2 per @c: more then -> done!
@c: closed -> seen`,
      ],
    );
  const refused = told(3);
  expect(Result.isFailure(refused) && refused.failure.code).toBe("fix");
  expect(Result.isSuccess(told(4))).toBe(true);
});

it("F1 an ending only another child can bring in time is no way through for this input", () => {
  // Both children can end the kid, but a turn of `a` first says the notice that ends the caller.
  const kid = `from . use editor
inputs go a.go
       other b.go
outputs closed { commit }
editor as a
editor as b
@a: edited -> closed!
@a: edited -> notice
@b: edited -> closed!`;
  const top = (input: string, to: string) => `from . use kid
inputs ${input} c.${to}
outputs done { commit }
        stop { commit }
kid as c
@c: notice -> stop!
@c: closed -> done!`;
  for (const [to, reached] of [
    ["go", false],
    ["other", true],
  ] as const) {
    const step = Result.getOrThrow(job(["kid", kid], ["top", top("go", to)]));
    expect(resultsOf(step, "go")!.reached.has("done"), to).toBe(reached);
    const said = step.contract.outcomes.get("go")!.map(({ event }) => event);
    expect(said.includes("done"), to).toBe(reached);
  }
});

it("F1 the turn that ends a child can also say the notice a fix still needs", () => {
  const kid = child(
    "editor",
    "closed",
    `@a: edited -> ${record} max 2 then -> closed!\n@a: edited -> notice`,
  );
  const top = parent(
    "kid",
    `@c: closed -> seen\n@c: notice -> ${record} max 2 then -> done!`,
    "outputs done { commit }\n",
  );
  const open = Result.getOrThrow(job(["kid", kid], ["top", top]));
  expect(resultsOf(open, "go")!.reached.has("done")).toBe(true);
  const fix = job(["kid", kid], ["top", top.replace("inputs go", "inputs fix")]);
  expect(Result.isSuccess(fix)).toBe(true);
});

it("F5 a saved count is a whole number from zero to its cap", () => {
  const step = Result.getOrThrow(
    job(["top", parent("rival", capped("sent", 2) + "\n@c: closed -> seen")]),
  );
  const check = (remaining: number) =>
    checkPaths(step.contract.paths, { counts: [{ path: [], line: 0, remaining }] });
  for (const remaining of [0, 1, 2]) expect(Result.isSuccess(check(remaining))).toBe(true);
  for (const remaining of [-1, 0.5, 3, NaN, Infinity]) {
    const refused = check(remaining);
    expect(Result.isFailure(refused) && refused.failure.code, String(remaining)).toBe("contract");
  }
});
