import { expect, it } from "@effect/vitest";
import { checkPaths } from "@kalfa/fabsh";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Result, Schema } from "effect";

import {
  declarationOf,
  depthOf,
  draw,
  type Draft,
  inspect,
  randomFrom,
  read,
  resultsOf,
  stepsOf,
  textOf,
} from "./ScriptRounds.test-support.ts";

const slow = 120_000;
const impossible = "This fix cannot reach its promised result.";
const notShown = "The check could not show that this fix reaches its promised result.";

// Every script of a job, so a failure can be read and run again as it stands.
const show = (draft: Draft) =>
  stepsOf(draft)
    .map((step) => "# " + step.name + ("lines" in step ? "\n" + textOf(step) : ""))
    .join("\n");

type Library = Map<string, Parameters<typeof resultsOf>[0]>;
/** Read a job as a search prints it: `# name` before each script or native, each one before the steps it starts. */
function job(text: string, natives: Library) {
  const library: Library = new Map(natives);
  let top: Result.Result.Success<ReturnType<typeof read>> | undefined;
  for (const part of text.split(/^# /m).slice(1).toReversed()) {
    const [name = "", ...lines] = part.split("\n");
    const source = lines.join("\n").trim();
    if (!source) continue;
    const step = read(name, source, library);
    if (Result.isFailure(step)) return step;
    top = step.success;
    library.set(name, top);
  }
  return Result.succeed(top!);
}

const drawn: Library = new Map(
  (
    [
      ["one", [["a", false]]],
      [
        "two",
        [
          ["a", false],
          ["b", false],
        ],
      ],
      [
        "mixed",
        [
          ["a", false],
          ["f", true],
        ],
      ],
      ["once", [["f", true]]],
      ["sink", []],
    ] as const
  ).map(([name, events]) => [name, { declaration: declarationOf({ name, events }), steps: [] }]),
);

// Each hop of these fixes can happen, but no run takes them all. A search over drawn scripts found and shrank them.
const dead: readonly string[] = [
  `# s0
from . use s1, sink
inputs fix p0.i00
s1 as p0
sink as p1
@p0: x -> @p1.go { notes: commit }
@p0: pushed -> @p1.go { notes: commit } max 1 per @p0: x then -> pushed
# s1
from . use mixed, sink
inputs i00 p0.go
mixed as p0
sink as p1
@p0: f -> pushed
@p0: a -> x
@p0: a -> pushed
# sink
# mixed`,
  `# s0
from . use s1, sink
inputs fix p1.i00
outputs w { commit }
s1 as p0
s1 as p1
sink as p2
@p0: pushed -> x
@p0: x -> @p2.go { notes: commit }
@p1: pushed -> @p2.go { notes: commit } max 1 per @p1: x then -> w!
@p1: x -> @p2.go { notes: commit }
# s1
from . use once, one, sink
inputs i00 p0.go
once as p0
one as p1
sink as p2
@p0: f -> x
@p0: f -> pushed
@p1: a -> pushed
# sink
# once
# one`,
  `# s0
from . use s1, sink
inputs fix p0.i10
outputs w { commit }
s1 as p0
sink as p1
@p0: pushed -> @p1.go { notes: commit } max 2 per @p0: x then -> w!
@p0: z -> @p1.go { notes: commit }
@p0: x -> @p1.go { notes: commit }
# s1
from . use once, two, sink
inputs i10 p1.go
outputs z { commit }
once as p0
two as p1
sink as p2
@p1: a -> z!
@p0: f -> @p2.go { notes: commit }
@p1: b -> @p2.go { notes: commit } max 1 per @p0: f then -> x
@p1: b -> pushed
# sink
# once
# two`,
  `# s0
from . use s1, sink
inputs fix p0.i10
outputs z { commit }
s1 as p0
sink as p1
@p0: w -> z!
@p0: z -> x
@p0: x -> @p1.go { notes: commit } max 1 then -> z!
# s1
from . use mixed, sink
inputs i10 p1.go
outputs w { commit }
        z { commit }
mixed as p0
mixed as p1
sink as p2
@p0: a -> @p2.go { notes: commit } max 1 then -> x
@p0: a -> @p2.go { notes: commit } max 1 then -> x
@p0: f -> @p2.go { notes: commit }
@p1: f -> x max 1 then -> w!
@p1: a -> z!
# sink
# mixed`,
  `# s0
from . use s1, one, sink
inputs fix p0.i10
outputs w { commit }
s1 as p0
one as p1
sink as p2
@p0: x -> @p2.go { notes: commit }
@p0: pushed -> @p2.go { notes: commit } max 1 per @p0: x then -> pushed
@p0: z -> @p2.go { notes: commit }
@p1: a -> w!
@p0: w -> @p2.go { notes: commit }
# s1
from . use once, one, sink
inputs i10 p1.go
outputs z { commit }
        w { commit }
once as p0
one as p1
sink as p2
@p1: a -> x max 1 then -> z!
@p1: a -> pushed
@p0: f -> pushed max 1 then -> w!
# one
# sink
# once`,
  `# s0
from . use s1, sink
inputs fix p0.i10
outputs w { commit }
        z { commit }
s1 as p0
sink as p1
@p0: x -> w!
@p0: z -> @p1.go { notes: commit }
@p0: pushed -> @p1.go { notes: commit } max 1 then -> z!
@p0: w -> @p1.go { notes: commit }
# s1
from . use once, mixed, sink
inputs i10 p1.go
outputs w { commit }
        z { commit }
once as p0
mixed as p1
sink as p2
@p1: a -> @p2.go { notes: commit } max 2 then -> pushed
@p1: f -> w!
@p0: f -> pushed
@p1: a -> @p2.go { notes: commit } max 2 then -> z!
@p0: f -> x
# sink
# once
# mixed`,
  `# s0
from . use s1, s2, sink
inputs fix p1.i00
outputs z { commit }
s1 as p0
s2 as p1
sink as p2
@p0: w -> @p2.go { notes: commit }
@p1: pushed -> pushed
@p1: x -> z!
# s1
from . use once, sink
outputs w { commit }
once as p0
sink as p1
@p0: f -> w!
# s2
from . use mixed, sink
inputs i00 p0.go
mixed as p0
mixed as p1
sink as p2
@p0: f -> @p2.go { notes: commit }
@p1: f -> @p2.go { notes: commit }
@p0: a -> @p2.go { notes: commit } max 1 per @p1: f then -> x
@p0: a -> @p2.go { notes: commit } max 2 then -> pushed
@p1: a -> @p2.go { notes: commit }
# sink
# once
# mixed`,
  `# s2
from . use s3, s4, sink
inputs fix p1.i00
outputs w { commit }
s3 as p0
s4 as p1
sink as p2
@p1: pushed -> @p2.go { notes: commit } max 1 then -> @p0.i10 { notes: commit }
@p0: w -> w!
@p0: z -> pushed
# s3
from . use mixed, sink
inputs i10 p1.go
outputs w { commit }
        z { commit }
mixed as p0
mixed as p1
sink as p2
@p0: a -> @p2.go { notes: commit }
@p0: f -> w!
@p1: a -> @p2.go { notes: commit }
@p1: f -> z!
# s4
from . use mixed, sink
inputs i00 p0.go
mixed as p0
sink as p1
@p0: a -> pushed max 1 then -> @p1.go { notes: commit }
@p0: f -> pushed
# sink
# mixed`,
  `# s0
from . use s1, s2, sink
inputs fix p1.i10
outputs z { commit }
        w { commit }
s1 as p0
s2 as p1
sink as p2
@p1: w -> @p2.go { notes: commit }
@p0: x -> z!
@p1: x -> w!
@p0: pushed -> z!
@p1: pushed -> pushed
# s1
from . use once, mixed, sink
once as p0
mixed as p1
sink as p2
@p1: a -> pushed
@p0: f -> x
@p1: f -> @p2.go { notes: commit }
# s2
from . use once, one, sink
inputs i10 p1.go
outputs w { commit }
once as p0
one as p1
sink as p2
@p0: f -> w!
@p1: a -> @p2.go { notes: commit } max 2 then -> pushed
@p1: a -> @p2.go { notes: commit } max 1 per @p0: f then -> x
# sink
# once
# mixed
# one`,
];
it("F1 a fix whose hops can happen but never in one run is refused, as not shown", () => {
  for (const text of dead) {
    const refused = job(text, drawn);
    expect.soft(Result.isFailure(refused) && refused.failure.explanation, text).toBe(notShown);
    if (Result.isSuccess(refused)) continue;
    // The public input's own line is at fault, and the lines of the route no run could finish come with it.
    const top = text.slice(text.indexOf("\n") + 1);
    const { code, range, related } = refused.failure;
    expect.soft(code).toBe("fix");
    expect.soft(top.slice(range.start, range.end), text).toMatch(/^p\d$/);
    expect.soft(related.length, text).toBeGreaterThan(1);
    // Under another name the same input owes nothing, and the runner's own turns agree that it never gets there.
    const open = Result.getOrThrow(job(text.replace("inputs fix", "inputs open"), drawn));
    const { events, outputs } = open.declaration;
    const { reached, live } = resultsOf(open, "open")!;
    const kept = Object.hasOwn(events, "pushed")
      ? live.has("pushed")
      : Object.keys(outputs).some((o) => reached.has(o));
    expect.soft(kept, text).toBe(false);
  }
});

/**
 * Two and three levels, with and without questions. `could not show` must mean that the runner's own
 * turns never get there either. Two runs in the runner can cross in ways the check does not try, so a wrong refusal is
 * possible: the limit is one in a thousand accepted fixes.
 */
it.each([
  { levels: 2, questions: false, count: 500 },
  { levels: 3, questions: false, count: 100 },
  { levels: 3, questions: true, count: 100 },
])(
  "F1 a fix the check could not show is one that no order of events gets through ($levels levels, questions $questions)",
  ({ levels, questions, count }) => {
    const valid = Array.from({ length: levels }, () => 0);
    const wrong: string[] = [];
    let accepted = 0;
    for (let i = 0; i < count * runsFor({ fast: 3, full: 18 }); i++) {
      const draft = draw(randomFrom((levels + 20) * 1_000_003 + i * 7919), levels, questions);
      const open = inspect(draft);
      if (Result.isFailure(open)) continue;
      valid[depthOf(draft) - 1]!++;
      for (const input of draft.inputs.keys()) {
        const inputs = new Map(
          [...draft.inputs].map(([name, to]) => [name === input ? "fix" : name, to]),
        );
        const fix = { ...draft, inputs };
        const named = inspect(fix);
        if (Result.isSuccess(named)) accepted++;
        else if (named.failure.explanation !== impossible) {
          expect(named.failure.explanation).toBe(notShown);
          const { events, outputs } = open.success.declaration;
          const results = resultsOf(open.success, input, 20_000);
          const reached = Object.hasOwn(events, "pushed")
            ? results?.live.has("pushed")
            : Object.keys(outputs).some((out) => results?.reached.has(out));
          if (!results || reached) wrong.push(show(fix));
        }
      }
    }
    console.info("valid jobs by level", valid, "accepted fixes", accepted);
    // A job that fails to read is skipped, so a depth nobody could read would otherwise pass unseen.
    for (const n of valid) expect(n).toBeGreaterThan(count / 10);
    expect(accepted).toBeGreaterThan(count / 7);
    expect(wrong.length, wrong[0]).toBeLessThanOrEqual(accepted / 1000);
  },
  slow,
);

it("F1 the refusal lists the lines of the route it could not finish, in order, and no others", () => {
  const text = dead[0]!;
  const refused = job(text, drawn);
  if (Result.isSuccess(refused)) return expect.fail("accepted");
  const sources = new Map(
    text.split(/^# /m).map((part) => {
      const [name = "", ...lines] = part.split("\n");
      return [name, lines.join("\n").trim()];
    }),
  );
  const lines = refused.failure.related.map(({ source, start, end }) => {
    const name = source!.path.split("/").at(-1)!;
    return name + ": " + sources.get(name)!.slice(start, end);
  });
  expect(lines).toEqual(["s0: p0", "s1: p0", "s1: mixed as p0", "s1: pushed", "s0: pushed"]);
});

it("F1 a reply does not pass a question nobody answered, or a crash", () => {
  const [first = "", , third = ""] = dead;
  // The answer to a question comes from a person, so a push after it is not the fix's own.
  const asks = first
    .replace("use s1, sink", "use s1, sink, one")
    .replace("inputs fix p0.i00", "inputs fix p0.i00\n       answer p2.go")
    .replace("sink as p1\n", "sink as p1\none as p2\n@p0: x -> ? -> @p2.go\n@p2: a -> pushed\n");
  // Only a crash of the native that holds the reply leads on from here.
  const crashes = third
    .replace("use s1, sink", "use s1, verify, sink")
    .replace(
      "sink as p1\n",
      `sink as p1
verify as p2
@p0: gone -> @p2.check
@p2: verified -> w!
@p2: failed -> y
`,
    )
    .replace("@p1: a -> z!", "@p1: a -> z!\n@p1: ended -> gone {}");
  const natives: Library = new Map(drawn);
  natives.set(...program("verify", "check", "verified failed"));
  for (const text of [asks, crashes]) {
    const refused = job(text, natives);
    expect.soft(Result.isFailure(refused) && refused.failure.explanation, text).toBe(notShown);
    const open = Result.getOrThrow(job(text.replace("inputs fix", "inputs open"), natives));
    const { reached, live } = resultsOf(open, "open")!;
    const kept = Object.hasOwn(open.declaration.events, "pushed")
      ? live.has("pushed")
      : reached.size > 0;
    expect.soft(kept, text).toBe(false);
  }
});

type Line = Draft["lines"][number];
/** The same draft with each action of the top script that says a public event changed. */
const retell = (draft: Draft, change: (said: Line["to"], line: number) => Line["to"]) => ({
  ...draft,
  lines: draft.lines.map(({ from, to, cap }, i) => {
    const tell = (a: Line["to"]) => ("notice" in a || "ending" in a ? change(a, i) : a);
    return cap
      ? { from, to: tell(to), cap: { ...cap, after: tell(cap.after) } }
      : { from, to: tell(to) };
  }),
});
const owes = (draft: Draft, input: string) => {
  const open = inspect(draft);
  if (Result.isFailure(open)) return;
  const { events, outputs } = open.success.declaration;
  const results = resultsOf(open.success, input, 1500);
  if (!results) return;
  const builder = Object.hasOwn(events, "pushed") || !Object.keys(outputs).length;
  if (builder && Object.hasOwn(outputs, "pushed")) return;
  return { ...results, said: builder ? ["pushed"] : Object.keys(outputs) };
};
/** Whether one line of the top script that says the promise can carry the reply, and another cannot. */
function oneRouteDies(draft: Draft, input: string, said: readonly string[]) {
  const names: string[] = [];
  const told = retell(draft, (a, i) => {
    const name = "notice" in a ? a.notice : "ending" in a ? a.ending : "";
    if (!said.includes(name)) return a;
    names.push("r" + i + "n" + names.length);
    return "notice" in a ? { notice: names.at(-1)! } : { ending: names.at(-1)! };
  });
  const open = inspect(told);
  if (Result.isFailure(open)) return false;
  const results = resultsOf(open.success, input, 1500);
  const alive = names.filter((n) => results?.[said[0] === "pushed" ? "live" : "reached"].has(n));
  return !!results && alive.length > 0 && alive.length < names.length;
}

/** Rare shapes, each drawn until enough of them ran, so that no common one hides them in a total. */
const shapes: readonly {
  readonly shape: string;
  readonly levels: number;
  readonly make: (draft: Draft, random: () => number) => Draft | undefined;
  readonly is?: typeof oneRouteDies;
}[] = [
  {
    shape: "three levels",
    levels: 3,
    make: (draft) => (depthOf(draft) === 3 ? draft : undefined),
  },
  {
    // Each promise is told only once its line has spent a cap, so other words have to come before the reply.
    shape: "a fix that starts late",
    levels: 2,
    make: (draft, random) => ({
      ...draft,
      lines: draft.lines.map((line): Line => {
        const { from, to, cap } = line;
        const promise = [to, cap?.after].find(
          (a) => a && ("ending" in a || ("notice" in a && a.notice === "pushed")),
        );
        if (!promise) return line;
        const count = cap?.count ?? 1 + Math.floor(random() * 3);
        return { from, to: { notice: "x" }, cap: { ...cap, count, after: promise } };
      }),
    }),
  },
  {
    // One route always lives here, so this row can only catch a wrong refusal.
    shape: "two routes of which one dies",
    levels: 2,
    make: (draft, random) => {
      const line = draft.lines[Math.floor(random() * draft.lines.length)]!;
      const lines = [...draft.lines];
      lines.splice(Math.floor(random() * (lines.length + 1)), 0, {
        from: line.from,
        to: { notice: "pushed" },
      });
      return { ...draft, lines };
    },
    is: oneRouteDies,
  },
];
it.each(shapes)(
  "F1 a fix is accepted as the runner can reach its promise: $shape",
  ({ shape, levels, make, is }) => {
    const wrong: string[] = [];
    const ran = { accepted: 0, refused: 0, "not shown": 0, skipped: 0 };
    const enough = runsFor({ fast: 30, full: 120 });
    for (let i = 0; i < 100 * enough && ran.accepted < enough; i++) {
      const random = randomFrom(31 * 1_000_003 + i * 7919);
      const draft = make(draw(random, levels, false), random);
      if (!draft || Result.isFailure(inspect(draft))) continue;
      for (const input of draft.inputs.keys()) {
        const truth = owes(draft, input);
        if (!truth) {
          ran.skipped++;
          continue;
        }
        if (is && !is(draft, input, truth.said)) continue;
        const inputs = new Map(
          [...draft.inputs].map(([name, to]) => [name === input ? "fix" : name, to]),
        );
        const fix = { ...draft, inputs };
        const named = inspect(fix);
        const reached = truth.said.some((n) =>
          truth[truth.said[0] === "pushed" ? "live" : "reached"].has(n),
        );
        if (Result.isSuccess(named)) ran.accepted++;
        else ran[named.failure.explanation === notShown ? "not shown" : "refused"]++;
        if (Result.isSuccess(named) !== reached) wrong.push(show(fix));
      }
    }
    console.info(shape, ran);
    expect(wrong.length, wrong[0]).toBe(0);
    expect(ran.accepted, shape).toBeGreaterThanOrEqual(enough);
  },
  slow,
);

// Every field an event of the landing scripts carries. Each native can say each of its events at any time.
const said = Schema.Struct({
  commit: Schema.String,
  why: Schema.String,
  notes: Schema.String,
  brief: Schema.String,
  plan: Schema.String,
});
const told = Schema.Struct({ notes: Schema.String }).annotate({ actions: [] });
const bare = Schema.Struct({}).annotate({ actions: [] });
const program = (name: string, inputs: string, ordinary: string, final = "") => {
  const words = (list: string) => list.split(" ").filter(Boolean);
  const declaration = Program.make(name, {
    args: {},
    inputs: Object.fromEntries(
      words(inputs).map((input) => [input, ["fix", "answer"].includes(input) ? told : bare]),
    ),
    events: {
      ...Object.fromEntries(words(ordinary).map((event) => [event, said])),
      ...Object.fromEntries(words(final).map((event) => [event, said.annotate({ final: true })])),
    },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  return [name, { declaration, steps: [] }] as const;
};
const landing: Library = new Map([
  program("edit", "write fix", "edited stuck"),
  program("verify", "check", "verified failed"),
  program("push", "submit", "propose push stuck"),
  program("changerequest", "propose push", "pushed refused moved"),
  program("check_push", "pushed refused moved", "pushed stuck"),
  program("pickup", "", "", "held blocked"),
  program("check_plan", "check", "", "ready blocked"),
  program("assign_ticket", "if_empty", "", "assigned kept failed"),
  program("read_change_request", "read", "", "absent open queued merged closed"),
  program("plan", "check prepare answer", "needs_plan", "ready stopped"),
  program("ci", "check observe", "passed failed canceled unchecked"),
  program("review", "check", "approved changes stuck"),
  program("deliver", "ready observe", "replaced failed withdrawn", "landed"),
]);
// The scripts of the guide and the adopted program list, without their arguments. `check_after_land` calls its input `repair`.
type Name = keyof typeof scripts;
const scripts = {
  build_change: `from . use edit, verify, push, check_push, changerequest

inputs write editor.write
       fix editor.fix

edit as editor
verify as verifier
push as publisher
changerequest as writer
check_push as receipts

@editor: edited     -> @verifier.check
@editor: stuck      -> stuck
@verifier: verified -> @publisher.submit
@verifier: failed   -> stuck
@publisher: propose -> @writer.propose
@publisher: push    -> @writer.push
@publisher: stuck   -> stuck
@writer: pushed     -> @receipts.pushed
@writer: refused    -> @receipts.refused
@writer: moved      -> @receipts.moved
@receipts: pushed   -> pushed
@receipts: stuck    -> stuck`,
  build: `from . use pickup, check_plan, build_change

inputs fix builder.fix

pickup as job
check_plan as checked
build_change as builder

@job: held        -> @checked.check
@job: blocked     -> stuck
@checked: ready   -> @builder.write
@checked: blocked -> stuck
@builder: pushed  -> pushed
@builder: stuck   -> stuck`,
  prepare_change: `from . use pickup, read_change_request, plan
from . use assign_ticket

inputs  answer planner.answer
outputs ready { brief, plan }
        open { commit }
        delivering { commit }
        stopped {}

pickup as job
assign_ticket as owner
read_change_request as change
plan as planner

@job: held        -> @owner.if_empty
@job: blocked     -> stopped!
@owner: assigned  -> @change.read
@owner: kept      -> @change.read
@owner: failed    -> stopped!

@change: absent   -> @planner.check
@change: open     -> open!
@change: queued   -> delivering!
@change: merged   -> delivering!
@change: closed   -> stopped!
@planner: needs_plan -> @planner.prepare max 1 then -> stopped!
@planner: ready   -> ready!
@planner: stopped -> stopped!`,
  finish_change: `from . use ci, review, deliver

inputs  check ci.check
        observe ci.observe
        follow merger.observe
outputs landed { commit }
        stopped {}

ci as ci
review as reviewer
deliver as merger

@ci: unchecked      -> @ci.check max 1 per @merger: replaced
                       then -> stopped!
@ci: failed         -> failed
@ci: canceled       -> stopped!
@ci: passed         -> @reviewer.check

@reviewer: changes  -> changes
@reviewer: stuck    -> stopped!
@reviewer: approved -> @merger.ready

@merger: replaced   -> @ci.observe max 3 then -> stopped!
@merger: failed     -> merge_failed
@merger: withdrawn  -> stopped!
@merger: landed     -> landed!`,
  land: `from . use prepare_change, build_change, finish_change

inputs  answer start.answer
        fix builder.fix
outputs done { commit }
        stopped {}

prepare_change as start
build_change as builder
finish_change as checks

@start: ready      -> @builder.write
@start: open       -> @checks.observe
@start: delivering -> @checks.follow
@start: stopped    -> stopped!

@builder: pushed   -> @checks.check
@builder: stuck    -> @builder.fix { notes: why } max 1 then -> stopped!
@checks: failed    -> @builder.fix { notes: why } max 3 per @checks: changes
                      then -> stopped!
@checks: changes   -> @builder.fix max 2
                      then -> ? -> @builder.fix
@checks: merge_failed -> @builder.fix { notes: why } max 1 then -> stopped!

@checks: landed    -> done!
@checks: stopped   -> stopped!`,
  check_after_land: `from . use land, ci

inputs  answer job.answer
        fix job.fix
outputs done { commit }
        stopped {}

land as job
ci as after

@job: done        -> @after.check
@job: stopped     -> stopped!
@after: passed    -> done!
@after: failed    -> stopped!
@after: canceled  -> stopped!
@after: unchecked -> stopped!`,
};

const jobOf = (name: Name, uses: readonly Name[], edit = (_: Name, source: string) => source) =>
  job([name, ...uses].map((n) => "# " + n + "\n" + edit(n, scripts[n])).join("\n"), landing);
it("F1 every landing script of the guide keeps its fix, through each caller and at any cap", () => {
  const land = ["prepare_change", "build_change", "finish_change"] as const;
  for (const [name, uses] of [
    ["build_change", []],
    ["build", ["build_change"]],
    ["land", land],
    ["check_after_land", ["land", ...land]],
  ] as const)
    for (const cap of [undefined, 1, 20, 1_000_000]) {
      const step = jobOf(name, uses, (_, source) =>
        cap ? source.replace(/max \d+/g, "max " + cap) : source,
      );
      expect.soft(Result.isSuccess(step) || step.failure.explanation, name + " " + cap).toBe(true);
      // A start works with what the check of the file left.
      if (Result.isFailure(step)) continue;
      const start = checkPaths(step.success.contract!.paths, { bindings: new Map() });
      expect
        .soft(Result.isSuccess(start) || start.failure.explanation, name + " " + cap + " start")
        .toBe(true);
    }
});

it("F1 the landing scripts have room for five more builder steps and two more levels of callers", () => {
  const more = Array.from({ length: 5 }, (_, i) => "extra" + i);
  const builder = scripts.build_change
    .replace("verify as verifier", ["verifier", ...more].map((as) => "verify as " + as).join("\n"))
    .replace(
      "@verifier: verified -> @publisher.submit",
      [
        `@verifier: verified -> @${more[0]}.check`,
        ...more.flatMap((as, i) => [
          `@${as}: verified -> ${more[i + 1] ? `@${more[i + 1]}.check` : "@publisher.submit"}`,
          `@${as}: failed -> stuck`,
        ]),
      ].join("\n"),
    );
  // `check_after_land` and two callers above it, each with one public input that reaches the builder's `fix`.
  const steps = (input: string) => {
    const callers = ["land", "check_after_land", "above", "top"];
    const texts = callers.slice(1).map((name, i) => {
      const source = scripts.check_after_land
        .replace("use land,", `use ${callers[i]},`)
        .replace("land as job", callers[i] + " as job")
        .replace("fix job.fix", `${input} job.${i ? input : "fix"}`);
      return `# ${name}\n${source}`;
    });
    const step = Result.getOrThrow(
      job(
        [
          ...texts.toReversed(),
          "# land\n" + scripts.land,
          "# prepare_change\n" + scripts.prepare_change,
          "# build_change\n" + builder,
          "# finish_change\n" + scripts.finish_change,
        ].join("\n"),
        landing,
      ),
    );
    const { paths } = step.contract!;
    const starts = (left: number) =>
      Result.isSuccess(
        checkPaths({ ...paths, rest: { ...paths.rest, left } }, { bindings: new Map() }),
      );
    // The least that a start needs, found by halving.
    let [little, enough] = [0, paths.rest.left];
    expect(starts(enough)).toBe(true);
    while (enough - little > 1) {
      const middle = (little + enough) >> 1;
      if (starts(middle)) enough = middle;
      else little = middle;
    }
    return { file: 1_000_000 - paths.rest.left, start: enough };
  };
  expect({ repair: steps("repair"), fix: steps("fix") }).toEqual({
    repair: { file: 127_718, start: 125_651 },
    fix: { file: 242_443, start: 240_394 },
  });
});

it("F1 a landing whose reply needs other words first is shown too", () => {
  // Only after `count` failed merges does the next one end the job, and the reply must be in that one.
  for (const count of [1, 3, 50, 1_000_000]) {
    const step = jobOf(
      "land",
      ["prepare_change", "build_change", "finish_change"],
      (name, source) =>
        name === "land"
          ? source
              .replace(
                /@checks: merge_failed .*/,
                `@checks: merge_failed -> seen max ${count} then -> done!`,
              )
              .replace("landed    -> done!", "landed    -> stopped!")
          : source,
    );
    expect(Result.isSuccess(step) || step.failure.explanation, String(count)).toBe(true);
  }
});

it("F1 a search that runs out says that it could not show the fix, whatever the caps count to", () => {
  // Each step passes the reply on only after `count` words of its own, so every step has to speak alone first. All of these
  // fixes can reach the push. The search shows the short ones and gives up on the long one.
  const chain = (steps: number, count: number, beside: readonly string[] = []) => {
    const again = beside.length ? " per @beside: x" : "";
    const all = Array.from({ length: steps }, (_, i) => i);
    const next = (i: number) => (i + 1 < steps ? `@p${i + 1}.go { notes: commit }` : "pushed");
    return job(
      [
        `# top\nfrom . use one${beside.length ? ", l0" : ""}\ninputs fix p0.go`,
        ...all.map((i) => `one as p${i}`),
        ...(beside.length ? ["l0 as beside", "@beside: x -> seen"] : []),
        ...all.map((i) => `@p${i}: a -> seen max ${count}${again} then -> ${next(i)}`),
        ...beside,
      ].join("\n"),
      drawn,
    );
  };
  for (const [steps, count] of [
    [1, 1],
    [4, 2],
    [4, 1_000_000],
    [14, 2],
  ] as const)
    expect(Result.isSuccess(chain(steps, count)), steps + " steps, max " + count).toBe(true);
  for (const count of [2, 1_000_000]) {
    const long = chain(30, count);
    expect(Result.isFailure(long) && long.failure.explanation, String(count)).toBe(notShown);
  }
  // Each level of this one says its notice five times for each that it hears, so one word makes thousands. The limit must count
  // those, or giving up takes minutes. Each of them fills every cap again, so the search does not put that word off. A long job
  // must not cost more than a wide one.
  const levels = 5;
  const loud = Array.from({ length: levels + 1 }, (_, i) =>
    [
      `# l${i}\nfrom . use ${i < levels ? `l${i + 1}` : "one"}`,
      `inputs in p.${i < levels ? "in" : "go"}`,
      `${i < levels ? `l${i + 1}` : "one"} as p`,
      ...(i < levels ? Array.from({ length: 5 }, () => "@p: x -> x") : ["@p: a -> x"]),
    ].join("\n"),
  );
  for (const [name, big] of [
    ["loud", chain(30, 2, loud)],
    ["long", chain(100, 2)],
  ] as const)
    expect(Result.isFailure(big) && big.failure.explanation, name).toBe(notShown);
}, 60_000);
