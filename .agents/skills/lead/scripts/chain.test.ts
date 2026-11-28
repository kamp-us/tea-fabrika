import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { it as effectIt } from "@effect/vitest";
import * as Commit from "@kalfa/git/Commit";
import type { CommitId } from "@kalfa/git/CommitId";
import * as MemoryRepository from "@kalfa/git/memory";
import * as Ref from "@kalfa/git/Ref";
import * as Settings from "@kalfa/git/Settings";
import * as Tree from "@kalfa/git/Tree";
import { Agent } from "@kampus/fabrika-old";
import { runsFor } from "@kampus/vitest";
import {
  Array as Arr,
  String as Str,
  pipe,
  DateTime,
  Effect,
  Formatter,
  Layer,
  Match,
  Option,
  Order,
  Record as Rec,
  Result,
  Schema,
} from "effect";
import { Digest } from "effect/crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Answer, listUsd, NO_SPENT, runTurn, type Spent, stepRow } from "./agents.ts";
import {
  backstopFrom,
  briefOf,
  type Budget,
  ChainRecord,
  estimateIn,
  type Limits,
  type Mark,
  markFrom,
  stopReason,
  roundsIn,
  exitOf,
  judgedOf,
  type Line,
  lineOf,
  looseningEnd,
  makeMachine,
  judgedMove,
  lacks,
  QUEST_STEPS,
  moveFrom,
  moveOf,
  providers,
  readyAndRecord,
  recordReady,
  ticketNumber,
  RetriesExhausted,
  sectionsOf,
  slotRefusal,
  slotSchedule,
  STEPS,
  stepAgent,
  type StepName,
  stepsTable,
} from "./chain.ts";
import { FAULTS, faultFrom, MUTATION_AGENT, stepProvider } from "./drive.ts";
import * as BranchesTest from "./pr/BranchesTest.ts";
import * as PullRequestsTest from "./pr/PullRequestsTest.ts";
import { LeakGrepRefused } from "./pr/Pushes.ts";
import * as PushesTest from "./pr/PushesTest.ts";
import * as ReviewsTest from "./pr/ReviewsTest.ts";

/** The key of each Msg, Cmd and answer these laws write or expect, made by its schema (a tea Msg, Cmd and Sub are keyed on _tag; nothing shows an agent a banned shape, so shape rules cover tests and tooling too).
 *  A law hands a cell or expects of a Cmd only the fields it reads, so a case holds the key alone. */
const Tag = Schema.TaggedUnion({
  start: {},
  step_run: {},
  step_run_ok: {},
  step_run_err: {},
  judge: {},
  judge_ok: {},
  host_run: {},
  host_run_ok: {},
  pr_open: {},
  pr_open_ok: {},
  typecheck_read: {},
  typecheck_read_ok: {},
  typecheck_read_err: {},
  loosen: {},
  loosen_ok: {},
  loosen_err: {},
  land: {},
  land_ok: {},
});

// Today's tooling. The quest machine is pure and stepped by hand here; nothing runs an agent.
const options = { seed: 119120, numRuns: 300 };

// Every step the chain can start at, and the quest's own steps (mutation testing runs on a schedule against main, not in a pull request: no mutation step).
const step = fc.constantFrom(...STEPS);

const questStep = fc.constantFrom(...QUEST_STEPS);

const sha = fc.stringMatching(/^[0-9a-f]{40}$/);

const word = fc.stringMatching(/^[a-z][a-z ]{0,30}[a-z]$/);

const outcome = fc.oneof(
  fc.constant("done"),
  fc.constant("skip:step_said"),
  fc.constantFrom("send:tests:step_said", "send:build:step_said", "send:tests:exam_paths", "send:mutation:step_said"),
  fc.constant("send:plan:plancheck"),
  fc.constantFrom("ask:lead:question", "ask:lead:lockfile"),
  fc.constantFrom("refused:agent_cap", "refused:low_disk"),
  fc.constantFrom("refused:plan_unapproved", "refused:shared_ticket", "refused:branch_checked_out"),
  fc.constantFrom("stuck:timeout", "stuck:no_answer", "stuck:crash", "stuck:fetch_failed"),
);

const line = (o: string, head: string, reason = "why", listUsd: number | null = null): Line => ({
  outcome: o,
  head,
  reason,
  fault: faultFrom(o, reason),
  report: null,
  box: "b",
  exit: 0,
  listUsd,
});

/** The machine's limits: the quest budget rule's intensity of 3 in 5, and a backstop only when one is given. */
const limits = (maxSteps: number, backstop: Budget | null = null, maxStucks = 3): Limits => ({
  maxSteps,
  maxStucks,
  intensity: { count: 3, within: 5 },
  backstop,
});

type Stepped = ReturnType<ReturnType<typeof makeMachine>["update"]["start"]>;

/** A host step answered skip, as for a quest brief with no `## host`; any other state stays. */
// SAFETY: `host_run_ok` reads only `m.value`, here a skip outcome with its head and
// reason; no cell in chain.ts reads the `cmd` a real answer also carries.
const hostSkipped = (machine: ReturnType<typeof makeMachine>, [m, cmds]: Stepped): Stepped =>
  m.phase === "hosting"
    ? machine.update.host_run_ok(m, {
        ...Tag.cases.host_run_ok.make({}),
        value: { outcome: "skip", head: "", reason: "no host section" },
      } as never)
    : [m, cmds];

/** CI's typecheck job answered green; any other state stays. */
// SAFETY: `typecheck_read_ok` reads only `m.value`, here the green verdict; no
// cell in chain.ts reads the `cmd` a real answer also carries.
const typechecked = (machine: ReturnType<typeof makeMachine>, [m, cmds]: Stepped): Stepped =>
  m.phase === "typechecking"
    ? machine.update.typecheck_read_ok(m, {
        ...Tag.cases.typecheck_read_ok.make({}),
        value: { _tag: "green" },
      } as never)
    : [m, cmds];

describe("T341 the chain's moves follow the five verbs, today's tooling", () => {
  // Mutation testing runs on a schedule against main, not in a pull request: a quest's steps are tests -> build -> review; a mutation step (a quest started there)
  // hands to review. Plants: build hands to mutation; mutation hands to build; skip stops the walk.
  it("property: done walks tests -> build -> review -> open; a started mutation goes to review; skip walks the same way", () => {
    const walk: Record<StepName, string> = {
      tests: "build",
      build: "review",
      mutation: "review",
      review: "open",
    };

    fc.assert(
      fc.property(step, fc.constantFrom("done", "skip:step_said"), word, (s, o, reason) => {
        const m = moveOf(s, line(o, "h", reason), 0, 3);
        expect(m._tag === "step" ? m.step : m._tag).toBe(walk[s]);

        if (m._tag === "step") {
          expect(m.note).toBe("");
          expect(m.step).not.toBe("mutation");
        }
      }),
      options,
    );
  });

  it("property: a send goes to the quest step it names with the sender's word; a send to plan or mutation parks", () => {
    fc.assert(
      fc.property(step, questStep, word, (from, to, reason) => {
        fc.pre(from !== to);
        const m = moveOf(from, line(`send:${to}:step_said`, "h", reason), 0, 3);
        expect(m).toMatchObject({ _tag: "step", step: to });

        if (m._tag === "step") {
          expect(m.note).toContain(reason);
        }

        expect(moveOf(from, line("send:plan:plancheck", "h", reason), 0, 3)._tag).toBe("park");
        const toMutation = moveOf(from, line("send:mutation:step_said", "h", reason), 0, 3);
        expect(toMutation._tag).toBe("park");

        if (toMutation._tag === "park") {
          expect(toMutation.reason).toContain(reason);
        }
      }),
      options,
    );
  });

  // 2026-11-11: a tests step on Codex answered send tests round after round. Plant: drop the
  // `to === step` check in moveOf, and every case here runs the same step again.
  it("property: a send to the step that sent it is never another round of that step: it goes to judgment", () => {
    fc.assert(
      fc.property(questStep, fc.nat({ max: 4 }), word, (s, stucks, reason) => {
        const m = moveOf(s, line(`send:${s}:step_said`, "h", reason), stucks, 3);
        expect(m).toEqual({ _tag: "judge" });
      }),
      options,
    );
  });

  it("a question goes to judgment, a lockfile ask parks with drive's own words", () => {
    fc.assert(
      fc.property(step, word, (s, reason) => {
        expect(moveOf(s, line("ask:lead:question", "h", reason), 0, 3)._tag).toBe("judge");
        const m = moveOf(s, line("ask:lead:lockfile", "h", reason), 0, 3);
        expect(m).toEqual({ _tag: "park", reason });
      }),
      options,
    );
  });

  it("a slot refusal is the one outcome the schedule retries; any refusal that reaches the moves parks", () => {
    fc.assert(
      fc.property(step, outcome, (s, o) => {
        const [verb, check] = Str.split(o, ":");
        const slot = verb === "refused" && (check === "agent_cap" || check === "low_disk");
        expect(slotRefusal(o)).toBe(slot ? check : null);

        if (verb === "refused") {
          expect(moveOf(s, line(o, "h"), 0, 3)._tag).toBe("park");
        }
      }),
      options,
    );
  });

  it("the slot schedule is spaced by the wait, and running out is a typed RetriesExhausted", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 }), word, (minutes, reason) => {
        expect(slotSchedule(minutes)).toBeDefined();

        const e = RetriesExhausted.make({
          schedule: `slotSchedule(${minutes} minutes)`,
          times: 7,
          reason,
        });

        expect(e._tag).toBe("RetriesExhausted");
        expect(e.reason).toBe(reason);
      }),
      options,
    );
  });

  it("a stuck goes to judgment until MaxStucks in a row on one step, then parks", () => {
    fc.assert(
      fc.property(step, fc.nat({ max: 6 }), fc.integer({ min: 1, max: 5 }), word, (s, stucks, max, reason) => {
        const m = moveOf(s, line(`stuck:${pipe(reason, Str.replaceAll(" ", "_"))}`, "h", reason), stucks, max);
        expect(m._tag).toBe(stucks >= max ? "park" : "judge");
      }),
      options,
    );
  });

  it("every outcome has exactly one move, never a throw", () => {
    fc.assert(
      fc.property(step, outcome, fc.nat({ max: 4 }), fc.integer({ min: 1, max: 8 }), (s, o, stucks, max) => {
        const m = moveOf(s, line(o, "h"), stucks, max);
        expect(["step", "judge", "open", "park"]).toContain(m._tag);
      }),
      options,
    );
  });
});

describe("T341 the judgment agent's answer, today's tooling", () => {
  it("reads the last answer line: a send names a quest step and carries its note; park carries its why", () => {
    fc.assert(
      fc.property(questStep, word, word, (s, note, chatter) => {
        const sent = judgedOf(`${chatter}\n\nanswer: send ${s} ${note}\n`);
        expect(sent).toMatchObject({ _tag: "step", step: s });

        if (sent._tag === "step") {
          expect(sent.note).toContain(note);
        }

        expect(judgedOf(`answer: send ${s} old\n${chatter}\nanswer: park ${note}`)).toEqual({
          _tag: "park",
          reason: note,
        });
      }),
      options,
    );
  });

  it("no answer line, or one naming a step that is not a quest step, parks", () => {
    expect(judgedOf("I think the build should run again").toString()).toBe(judgedOf("").toString());
    expect(judgedOf("answer: send plan fix it")._tag).toBe("park");
    expect(judgedOf("")._tag).toBe("park");
    // pinned: the scheduled-mutation rule, a quest has no mutation step, so an older answer that names one parks.
    expect(judgedOf("answer: send mutation rerun it")).toEqual({ _tag: "park", reason: "rerun it" });
  });
});

describe("T341 the quest brief is cut into one brief per step, today's tooling", () => {
  const questBrief = Arr.join(
    [
      "Shared: ticket 7, today's tooling.",
      "## tests",
      "Write the laws.",
      "## build",
      "Make them green.",
      "## mutation",
      "Run stryker.",
      "## review",
      "Sweep.",
      "## pr",
      "# T7 the title",
      "What changed.",
    ],
    "\n",
  );

  it("each step gets the shared head, its own section, and the quest's facts", () => {
    fc.assert(
      fc.property(step, sha, sha, fc.nat({ max: 20 }), word, (s, head, root, round, note) => {
        const cut = sectionsOf(questBrief);

        const text = briefOf(cut, s, {
          ticket: "7",
          branch: "fabrikalfa/x",
          plan: "p.md",
          root,
          head,
          round,
          heads: { tests: head },
          commits: [{ step: "tests", sha: head }],
          note,
          host: s === "review" ? `done at ${head}: 2 host commands passed` : null,
          plants: s === "review" ? "## Plant records\n\n- L1, at 0123abcd:" : null,
        });

        expect(text).toContain("Shared: ticket 7");
        expect(text).toContain(cut.sections[s] ?? "nothing");

        for (const other of STEPS) {
          if (other !== s) {
            expect(text).not.toContain(cut.sections[other] ?? "nothing");
          }
        }

        expect(text).not.toContain("What changed.");
        expect(text).toContain(`round ${round}`);
        expect(text).toContain(`Last round: ${note}`);
        expect(text).toContain(pipe(head, Str.slice(0, 8)));

        // A review gets the two full SHAs its template needs; a mutation its build range.
        if (s === "review") {
          expect(text).toContain(`: done at ${head}: 2 host commands passed`);
          expect(text).toContain(`Reviewed head: fabrikalfa/x-wip at ${head}`);
          expect(text).toContain(`Parent base: origin/main at ${root}`);
          // Ticket 850: a review reads the quest's plant records, which its box cannot open.
          expect(text).toContain("## Plant records\n\n- L1, at 0123abcd:");
        }

        if (s === "mutation") {
          expect(text).toContain("T=7, BUILD=");
        }
      }),
      options,
    );
  });

  // 2026-11-11: heads fill only on a done, so a quest with partial commits read "No step has
  // committed yet." Plants: print the none line whenever heads is empty; list only the last commit
  // of each step; drop the unread case into the none line.
  it("property: the round facts name every step commit by step, and say none only when there are none", () => {
    const commit = fc.record({ step: fc.constantFrom("tests", "build", "lead", "unsigned"), sha });
    fc.assert(
      fc.property(step, fc.array(commit, { maxLength: 8 }), (s, commits) => {
        const text = briefOf(sectionsOf(questBrief), s, {
          ticket: "7",
          branch: "fabrikalfa/x",
          plan: "p.md",
          root: pipe("r", Str.repeat(40)),
          head: pipe("h", Str.repeat(40)),
          round: 1,
          heads: {},
          commits,
          note: "",
          host: null,
          plants: null,
        });

        expect(pipe(text, Str.includes("No step has committed yet."))).toBe(commits.length === 0);
        expect(text).not.toContain("could not be read");

        for (const c of commits) {
          const by = new RegExp(`[:;] ${c.step} [0-9a-f ]*\\b${pipe(c.sha, Str.slice(0, 8))}\\b`);
          expect(text).toMatch(by);
        }
      }),
      options,
    );

    const unread = briefOf(sectionsOf(questBrief), "tests", {
      ticket: "7",
      branch: "fabrikalfa/x",
      plan: "p.md",
      root: pipe("r", Str.repeat(40)),
      head: pipe("h", Str.repeat(40)),
      round: 1,
      heads: {},
      commits: null,
      note: "",
      host: null,
      plants: null,
    });

    expect(unread).toContain("The quest's step commits could not be read");
    expect(unread).not.toContain("No step has committed yet.");
  });

  it("format: the pr section's first line is the title; a heading's case does not matter", () => {
    const cut = sectionsOf(pipe(questBrief, Str.replace("## pr", "## PR")));
    expect(cut.sections.pr == null ? undefined : Str.split(cut.sections.pr, "\n")[0]).toBe("# T7 the title");
    expect(Arr.sort(Rec.keys(cut.sections), Order.String)).toEqual(Arr.sort([...STEPS, "pr"], Order.String));
  });

  // Mutation testing runs on a schedule against main, not in a pull request: a brief needs no `## mutation`; an older one that has it is accepted. Plants: demand
  // every STEPS section; refuse a brief that has mutation; drop pr from the needed list.
  it("property: a brief lacks only what its start needs: quest steps and pr always, mutation only to start there", () => {
    const sections = fc.subarray([...STEPS, "pr"]);
    fc.assert(
      fc.property(sections, step, (have, start) => {
        const text = Arr.join(["Shared.", ...Arr.flatMap(have, (k) => [`## ${k}`, `body of ${k}`])], "\n");
        const needed = [...QUEST_STEPS, ...(start === "mutation" ? ["mutation"] : []), "pr"];
        expect(Arr.sort(lacks(sectionsOf(text), start), Order.String)).toEqual(
          Arr.sort(
            Arr.filter(needed, (k) => !have.includes(k)),
            Order.String,
          ),
        );
      }),
      options,
    );
    const withoutMutation = pipe(questBrief, Str.replace("## mutation\nRun stryker.\n", ""));
    expect(sectionsOf(withoutMutation).sections.mutation).toBeUndefined();

    for (const start of QUEST_STEPS) {
      expect(lacks(sectionsOf(withoutMutation), start)).toEqual([]);
      expect(lacks(sectionsOf(questBrief), start)).toEqual([]);
    }

    expect(lacks(sectionsOf(withoutMutation), "mutation")).toEqual(["mutation"]);
  });
});

describe("T341 drive's last line is what the chain reads, today's tooling", () => {
  it("takes the last JSON line with an outcome, over gc chatter before it, and none is null", () => {
    fc.assert(
      fc.property(outcome, sha, word, fc.integer({ min: 0, max: 40 }), (o, head, reason, exit) => {
        const out = `keep box x: busy\n${JSON.stringify({ outcome: "plan-only" })}\n${JSON.stringify({ outcome: o, head, reason, report: null, box: "b", exit })}\n`;
        expect(lineOf(out, 1)).toEqual({
          outcome: o,
          head,
          reason,
          fault: faultFrom(o, reason),
          report: null,
          box: "b",
          exit,
          listUsd: null,
        });
        expect(lineOf("nothing here\n", 30)).toBeNull();
      }),
      options,
    );
  });
});

describe("T341 the quest machine, stepped by hand, today's tooling", () => {
  const machine = makeMachine(limits(16));

  const start = () => {
    const [idle] = machine.init(null, undefined);

    return machine.update.start(idle, { ...Tag.cases.start.make({}), step: "tests" });
  };

  // Every review hosts first; these laws are about the other steps, so the host step skips.
  // SAFETY: `step_run_ok` reads only `m.value`, here the walk's Line `l`; no
  // cell in chain.ts reads the `cmd` a real answer also carries.
  const ran = (m: ReturnType<typeof start>[0], l: Line) =>
    hostSkipped(machine, machine.update.step_run_ok(m, { ...Tag.cases.step_run_ok.make({}), value: l } as never));

  it("scenario: a clean quest runs tests, build and review, opens the PR, runs loosening.sh and lands it, with exit 0", () => {
    let [m, cmds] = start();
    expect(cmds[0]).toMatchObject({ ...Tag.cases.step_run.make({}), step: "tests", round: 1 });
    const heads: string[] = [];

    for (const [i, s] of QUEST_STEPS.entries()) {
      expect(m).toMatchObject({ phase: "stepping", step: s });
      const head = pipe(String(i + 1), Str.repeat(40));
      heads.push(head);
      [m, cmds] = ran(m, line("done", head));
    }

    expect(m.phase).toBe("opening");
    expect(cmds[0]).toMatchObject({ ...Tag.cases.pr_open.make({}), head: heads[2] });
    // SAFETY: `pr_open_ok` reads only `m.value`, here PR 42 opened; no cell
    // in chain.ts reads the `cmd` a real answer also carries.
    [m, cmds] = machine.update.pr_open_ok(m, {
      ...Tag.cases.pr_open_ok.make({}),
      value: { pr: 42, detail: "opened" },
    } as never);
    expect(cmds[0]).toMatchObject({ ...Tag.cases.typecheck_read.make({}), pr: 42, head: heads[2] });
    [m, cmds] = typechecked(machine, [m, cmds]);
    expect(cmds[0]).toMatchObject({ ...Tag.cases.loosen.make({}), pr: 42, head: heads[2] });
    // SAFETY: `loosen_ok` reads only `m.value`, here exit 0 with loosening's clean
    // line; no cell in chain.ts reads the `cmd` a real answer also carries.
    [m, cmds] = machine.update.loosen_ok(m, {
      ...Tag.cases.loosen_ok.make({}),
      value: { code: 0, text: "loosening: 0 hits in 0 exam files" },
    } as never);
    expect(cmds[0]).toMatchObject({ ...Tag.cases.land.make({}), pr: 42 });
    // SAFETY: `land_ok` reads only `m.value`, here a queued PR; no cell in
    // chain.ts reads the `cmd` a real answer also carries.
    [m] = machine.update.land_ok(m, {
      ...Tag.cases.land_ok.make({}),
      value: { ok: true, detail: "pr 42: queued at 0123" },
    } as never);
    expect(m.phase).toBe("over");

    if (m.phase === "over") {
      expect(m.end.kind).toBe("done");
      expect(exitOf(m.end)).toBe(0);
      expect(m.quest.heads).toEqual({
        tests: heads[0],
        build: heads[1],
        review: heads[2],
      });
    }
  });

  // The scheduled-mutation rule. Plants: route build's done to mutation; let a judgment or a send start mutation.
  it("property: no path from a quest started at tests, build or review ever runs mutation", () => {
    const answer = fc.oneof(
      outcome.map((o) => ({ _tag: "line" as const, o })),
      fc
        .constantFrom(
          "answer: send mutation rerun",
          JSON.stringify({ _tag: "step", step: "mutation", note: "rerun" }),
          "answer: send build fix",
          "answer: send review again",
        )
        .map((text) => ({ _tag: "judged" as const, text })),
    );

    fc.assert(
      fc.property(questStep, fc.array(answer, { maxLength: 20 }), (first, answers) => {
        const [idle] = machine.init(null, undefined);
        let [m, cmds] = machine.update.start(idle, { ...Tag.cases.start.make({}), step: first });
        const started: string[] = Arr.flatMap(cmds, (c) => (c._tag === "step_run" ? [c.step] : []));

        for (const a of answers) {
          if (m.phase === "stepping" && a._tag === "line") {
            [m, cmds] = ran(m, line(a.o, pipe("c", Str.repeat(40))));
          } else if (m.phase === "judging" && a._tag === "judged") {
            // SAFETY: `judge_ok` reads only `m.value`, here the judgment's text; no
            // cell in chain.ts reads the `cmd` a real answer also carries.
            [m, cmds] = machine.update.judge_ok(m, {
              ...Tag.cases.judge_ok.make({}),
              value: { text: a.text },
            } as never);
          } else {
            continue;
          }

          started.push(...Arr.flatMap(cmds, (c) => (c._tag === "step_run" ? [c.step] : [])));
          expect(m.phase === "stepping" || m.phase === "judging" ? m.step : "none").not.toBe("mutation");
        }

        expect(started).not.toContain("mutation");
      }),
      options,
    );
  });

  it("property: after a done build the quest runs review, whatever ran before", () => {
    fc.assert(
      fc.property(fc.constantFrom("tests", "build"), sha, (first, head) => {
        const [idle] = machine.init(null, undefined);
        let [m, cmds] = machine.update.start(idle, { ...Tag.cases.start.make({}), step: first });

        if (first === "tests") {
          [m, cmds] = ran(m, line("done", head));
        }

        expect(m).toMatchObject({ phase: "stepping", step: "build" });
        [m, cmds] = ran(m, line("done", head));
        expect(m).toMatchObject({ phase: "stepping", step: "review" });
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.step_run.make({}), step: "review" })]);
      }),
      options,
    );
  });

  // A quest parked inside its mutation step before the scheduled-mutation rule is not stranded. Plants: refuse a mutation
  // start; send a started mutation's done to build; run mutation twice.
  it("property: a quest started at mutation runs that one step, then review", () => {
    fc.assert(
      fc.property(fc.constantFrom("done", "skip:step_said"), sha, (o, head) => {
        const [idle] = machine.init(null, undefined);
        let [m, cmds] = machine.update.start(idle, { ...Tag.cases.start.make({}), step: "mutation" });
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.step_run.make({}), step: "mutation", round: 1 })]);
        [m, cmds] = ran(m, line(o, head));
        expect(m).toMatchObject({ phase: "stepping", step: "review" });
        // Round 2 is the host step's.
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.step_run.make({}), step: "review", round: 3 })]);
        [m, cmds] = ran(m, line("done", head));
        expect(m.phase).toBe("opening");
      }),
      options,
    );
  });

  it("a send back reruns the named step with the sender's word in its note", () => {
    fc.assert(
      fc.property(questStep, word, (to, reason) => {
        let [m, cmds] = start();
        [m, cmds] = ran(m, line("done", pipe("a", Str.repeat(40))));
        [m, cmds] = ran(m, line(`send:${to}:step_said`, pipe("b", Str.repeat(40)), reason));

        // The build is the sender here: a send to itself goes to judgment, never another round.
        if (to === "build") {
          expect(m.phase).toBe("judging");
          expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.judge.make({}), step: "build" })]);

          return;
        }

        expect(m).toMatchObject({ phase: "stepping", step: to });
        // A review hosts first, in round 3.
        expect(cmds[0]).toMatchObject({ ...Tag.cases.step_run.make({}), step: to, round: to === "review" ? 4 : 3 });

        if (cmds[0]?._tag === "step_run") {
          expect(cmds[0].note).toContain(reason);
        }
      }),
      options,
    );
  });

  it("a stuck asks for judgment; the judgment's send reruns that step, its park ends as ask (exit 20)", () => {
    fc.assert(
      fc.property(questStep, word, (to, reason) => {
        let [m, cmds] = start();
        [m, cmds] = ran(m, line("stuck:timeout", "", reason));
        expect(m.phase).toBe("judging");
        expect(cmds[0]).toMatchObject({ ...Tag.cases.judge.make({}), step: "tests" });

        const [sent, after] = hostSkipped(
          machine,
          // SAFETY: `judge_ok` reads only `m.value`, here a send answer's text; no
          // cell in chain.ts reads the `cmd` a real answer also carries.
          machine.update.judge_ok(m, {
            ...Tag.cases.judge_ok.make({}),
            value: { text: `answer: send ${to} ${reason}` },
          } as never),
        );

        expect(sent).toMatchObject({ phase: "stepping", step: to });
        expect(after[0]).toMatchObject({ ...Tag.cases.step_run.make({}), step: to });

        // SAFETY: `judge_ok` reads only `m.value`, here a park answer's text; no
        // cell in chain.ts reads the `cmd` a real answer also carries.
        const [parked] = machine.update.judge_ok(m, {
          ...Tag.cases.judge_ok.make({}),
          value: { text: `answer: park ${reason}` },
        } as never);

        expect(parked).toMatchObject({ phase: "over", end: { kind: "ask", reason } });

        if (parked.phase === "over") {
          expect(exitOf(parked.end)).toBe(20);
        }
      }),
      options,
    );
  });

  it("a RetriesExhausted on the step's err channel ends the quest as stuck (exit 30), naming the schedule", () => {
    fc.assert(
      fc.property(word, fc.integer({ min: 1, max: 9 }), (reason, times) => {
        const [m] = start();

        // SAFETY: `step_run_err` reads only `m.error`, here a RetriesExhausted with its schedule, tries
        // and reason; no cell in chain.ts reads the `cmd` a real answer also carries.
        const [over] = machine.update.step_run_err(m, {
          ...Tag.cases.step_run_err.make({}),
          error: {
            _tag: "RetriesExhausted",
            schedule: "slotSchedule(5 minutes)",
            times,
            reason,
          },
        } as never);

        expect(over).toMatchObject({ phase: "over", end: { kind: "stuck" } });

        if (over.phase === "over") {
          expect(over.end.reason).toContain("slotSchedule(5 minutes)");
          expect(over.end.reason).toContain(reason);
          expect(exitOf(over.end)).toBe(30);
          // Nothing moved: the quest's head is where it was.
          expect(over.quest.head).toBe("");
        }
      }),
      options,
    );
  });

  it("the step cap parks the quest as ask, never loops forever", () => {
    const small = makeMachine(limits(2));
    const [idle] = small.init(null, undefined);
    let [m] = small.update.start(idle, { ...Tag.cases.start.make({}), step: "tests" });
    // SAFETY: `step_run_ok` reads only `m.value`, here a done Line; no cell
    // in chain.ts reads the `cmd` a real answer also carries.
    [m] = small.update.step_run_ok(m, {
      ...Tag.cases.step_run_ok.make({}),
      value: line("done", pipe("a", Str.repeat(40))),
    } as never);
    // SAFETY: `step_run_ok` reads only `m.value`, here a second done Line; no
    // cell in chain.ts reads the `cmd` a real answer also carries.
    [m] = small.update.step_run_ok(m, {
      ...Tag.cases.step_run_ok.make({}),
      value: line("send:tests:step_said", pipe("b", Str.repeat(40))),
    } as never);
    expect(m).toMatchObject({ phase: "over", end: { kind: "ask" } });
  });
});

describe("the host step runs before every review of a new head, today's tooling", () => {
  const machine = makeMachine(limits(16));

  // SAFETY: `step_run_ok` reads only `m.value`, here the caller's Line `l`; no
  // cell in chain.ts reads the `cmd` a real answer also carries.
  const stepped = (m: Stepped[0], l: Line) =>
    machine.update.step_run_ok(m, { ...Tag.cases.step_run_ok.make({}), value: l } as never);

  // SAFETY: `host_run_ok` reads only `m.value`, here the caller's outcome, head and
  // reason; no cell in chain.ts reads the `cmd` a real answer also carries.
  const hosted = (m: Stepped[0], outcome: "done" | "skip" | "send" | "stuck", head: string, reason = "why") =>
    machine.update.host_run_ok(m, { ...Tag.cases.host_run_ok.make({}), value: { outcome, head, reason } } as never);

  /** A quest started at build whose build answered done at `head`. */
  const built = (head: string) => {
    const [idle] = machine.init(null, undefined);
    const [m] = machine.update.start(idle, { ...Tag.cases.start.make({}), step: "build" });

    return stepped(m, line("done", head));
  };

  // Plants: build hands straight to review; the host step takes no round; it runs at another head.
  it("property: a done build hosts at its head in its own round before review, and review runs at the host step's head", () => {
    fc.assert(
      fc.property(sha, sha, fc.constantFrom("done", "skip"), (head, after, outcome) => {
        const [m, cmds] = built(head);
        expect(m.phase).toBe("hosting");
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.host_run.make({}), head, round: 2 })]);
        const next = outcome === "done" ? after : head;
        const [r, rcmds] = hosted(m, outcome, outcome === "done" ? after : "");
        expect(r).toMatchObject({ phase: "stepping", step: "review", quest: { head: next, hosted: next } });
        expect(rcmds).toEqual([expect.objectContaining({ ...Tag.cases.step_run.make({}), step: "review", round: 3 })]);
      }),
      options,
    );
  });

  // The owner's ruling: a failed host run is a red check. Plants: send it to review; drop the lines.
  it("property: a host send goes back to build with the command's last lines in its note, and no review runs", () => {
    fc.assert(
      fc.property(sha, word, (head, said) => {
        const [m] = built(head);
        const [b, cmds] = hosted(m, "send", "", `host: \`node e2e.ts\` exited 1:\n${said}`);
        expect(b).toMatchObject({ phase: "stepping", step: "build" });
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.step_run.make({}), step: "build" })]);
        expect(Arr.flatMap(cmds, (c) => (c._tag === "step_run" ? [c.note] : []))[0]).toContain(said);
        expect(b.quest.hosted).toBeNull();
      }),
      options,
    );
  });

  it("property: a review sent again at the same head does not host again; a new head does", () => {
    fc.assert(
      fc.property(sha, sha, (head, other) => {
        const [m] = built(head);
        const [r] = hosted(m, "skip", "");
        // A review that sends itself goes to judgment; the judgment's send runs it again.
        const [judging] = stepped(r, line("send:review:step_said", head));
        expect(judging.phase).toBe("judging");

        // SAFETY: `judge_ok` reads only `m.value`, here a send-to-review answer's text;
        // no cell in chain.ts reads the `cmd` a real answer also carries.
        const [again, cmds] = machine.update.judge_ok(judging, {
          ...Tag.cases.judge_ok.make({}),
          value: { text: "answer: send review look again" },
        } as never);

        expect(again).toMatchObject({ phase: "stepping", step: "review" });
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.step_run.make({}), step: "review" })]);
        const [b] = stepped(r, line("send:build:step_said", head));
        const [moved, mcmds] = stepped(b, line("done", other));
        expect(moved.phase).toBe(other === head ? "stepping" : "hosting");
        expect(mcmds[0]?._tag).toBe(other === head ? "step_run" : "host_run");
      }),
      options,
    );
  });

  // The quest budget rule with the host step: its round is a step and its send a send back. Plants: give the host
  // step no round; leave its mark out of the window; count a host stuck against the quest.
  it("scenario: a host send is a send back in the budget's window, and the host round counts toward the backstop", () => {
    const h = pipe("a", Str.repeat(40));
    let [m] = built(h);

    for (let i = 0; i < 2; i++) {
      [m] = hosted(m, "send", "", "e2e red");
      expect(m).toMatchObject({ phase: "stepping", step: "build" });
      [m] = stepped(m, line("done", h));
      expect(m.phase).toBe("hosting");
    }

    // The window is now send, pass, send, pass: a third host send trips 3 in 5.
    const [sent] = hosted(m, "send", "", "e2e red");
    expect(sent).toMatchObject({ phase: "over", end: { kind: "ask", stop: { _tag: "intensity" } } });
    expect(sent.quest.window).toEqual(["send", "pass", "send", "pass", "send"]);
    // A host stuck is the tool's: marked, never counted, and the quest ends stuck.
    const [stuck] = hosted(m, "stuck", "", "botpush failed");
    expect(stuck).toMatchObject({ phase: "over", end: { kind: "stuck" } });
    expect(stuck.quest.window.at(-1)).toBe("tool");

    // Backstop of 2 steps: build is round 1, the host step round 2, so the review never starts.
    const small = makeMachine(limits(16, { steps: 2, dollars: 100 }));
    const [idle] = small.init(null, undefined);
    let [b, cmds] = small.update.start(idle, { ...Tag.cases.start.make({}), step: "build" });
    // SAFETY: `step_run_ok` reads only `m.value`, here a done Line at `h`; no
    // cell in chain.ts reads the `cmd` a real answer also carries.
    [b, cmds] = small.update.step_run_ok(b, { ...Tag.cases.step_run_ok.make({}), value: line("done", h) } as never);
    expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.host_run.make({}), round: 2 })]);
    // SAFETY: `host_run_ok` reads only `m.value`, here a skip outcome; no cell
    // in chain.ts reads the `cmd` a real answer also carries.
    [b, cmds] = small.update.host_run_ok(b, {
      ...Tag.cases.host_run_ok.make({}),
      value: { outcome: "skip", head: "", reason: "no section" },
    } as never);
    expect(cmds).toEqual([]);
    expect(b).toMatchObject({ phase: "over", end: { kind: "ask", stop: { _tag: "backstop", passed: "steps" } } });
  });

  it("scenario: a host stuck ends the quest stuck (exit 30), and a quest started at review hosts first", () => {
    const [m] = built(pipe("a", Str.repeat(40)));
    const [over] = hosted(m, "stuck", "", "git worktree add failed");
    expect(over).toMatchObject({ phase: "over", end: { kind: "stuck", reason: "host: git worktree add failed" } });

    if (over.phase === "over") {
      expect(exitOf(over.end)).toBe(30);
    }

    const [idle] = machine.init(null, undefined);
    const [started, cmds] = machine.update.start(idle, { ...Tag.cases.start.make({}), step: "review" });
    expect(started.phase).toBe("hosting");
    // The machine has no head yet: the handler reads the quest's state file for it.
    expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.host_run.make({}), head: "", round: 1 })]);
  });
});

describe("CI's typecheck job answers once the pull request opens, with no laptop typecheck (no push waits on a local typecheck, since CI runs it), today's tooling", () => {
  const machine = makeMachine(limits(16));

  type Machine = typeof machine;

  // A quest whose review said merge-ready at `head`, after `sends` sends back: the PR opens next.
  const merged = (head: string, sends = 0, on: Machine = machine) => {
    // SAFETY: `step_run_ok` reads only `m.value`, here the caller's Line `l`; no
    // cell in chain.ts reads the `cmd` a real answer also carries.
    const ran = (m: Stepped[0], l: Line) =>
      on.update.step_run_ok(m, { ...Tag.cases.step_run_ok.make({}), value: l } as never);

    const [idle] = on.init(null, undefined);
    let [m] = on.update.start(idle, { ...Tag.cases.start.make({}), step: sends > 0 ? "tests" : "build" });

    // Tests and build send each other back: a step's send to itself goes to judgment instead.
    for (let i = 0; i < sends; i++) {
      [m] = ran(m, line(`send:${i % 2 === 0 ? "build" : "tests"}:step_said`, head));
    }

    if (sends % 2 === 0 && sends > 0) {
      [m] = ran(m, line("done", head));
    }

    [m] = hostSkipped(on, ran(m, line("done", head)));

    return ran(m, line("done", head));
  };

  // The same quest with PR `pr` open at `head`: CI's typecheck job is next.
  const reviewed = (head: string, sends = 0, on: Machine = machine, pr = 7) => {
    const [m] = merged(head, sends, on);

    // SAFETY: `pr_open_ok` reads only `m.value`, here PR `pr` opened; no cell
    // in chain.ts reads the `cmd` a real answer also carries.
    return on.update.pr_open_ok(m, { ...Tag.cases.pr_open_ok.make({}), value: { pr, detail: "opened" } } as never);
  };

  // SAFETY: `typecheck_read_ok` reads only `m.value`, which each caller gives as a green, skipped
  // or red verdict; no cell in chain.ts reads the `cmd` a real answer also carries.
  const answered = (m: Stepped[0], value: unknown, on: Machine = machine) =>
    on.update.typecheck_read_ok(m, { ...Tag.cases.typecheck_read_ok.make({}), value } as never);

  const lines = fc.array(word, { minLength: 1, maxLength: 30 });
  const pr = fc.integer({ min: 1, max: 99_999 });

  it("property: a merge-ready review opens the PR at once, and CI's typecheck job at its head is read next", () => {
    fc.assert(
      fc.property(sha, pr, (head, n) => {
        const [opening, opens] = merged(head);
        expect(opening.phase).toBe("opening");
        expect(opens).toEqual([expect.objectContaining({ ...Tag.cases.pr_open.make({}), head })]);
        const [m, cmds] = reviewed(head, 0, machine, n);
        expect(m).toMatchObject({ phase: "typechecking", pr: n });
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.typecheck_read.make({}), pr: n, head })]);
      }),
      options,
    );
  });

  it("property: green goes on to loosening.sh; no answer goes on too, and the quest keeps why", () => {
    fc.assert(
      fc.property(sha, pr, word, (head, n, reason) => {
        const [m] = reviewed(head, 0, machine, n);
        const loosens = [expect.objectContaining({ ...Tag.cases.loosen.make({}), pr: n, head })];
        const [green, next] = answered(m, { _tag: "green" });
        expect(green).toMatchObject({ phase: "loosening", pr: n, quest: { unchecked: null } });
        expect(next).toEqual(loosens);
        const [skipped, also] = answered(m, { _tag: "skipped", reason });
        expect(skipped).toMatchObject({ phase: "loosening", pr: n, quest: { unchecked: reason } });
        expect(also).toEqual(loosens);

        // SAFETY: `typecheck_read_err` reads nothing off its Msg, so this unknown error steps it as
        // any would; no cell in chain.ts reads the `cmd` a real answer also carries.
        const [threw, again] = machine.update.typecheck_read_err(m, {
          ...Tag.cases.typecheck_read_err.make({}),
          error: { _tag: "unknown" },
        } as never);

        expect(threw).toMatchObject({ phase: "loosening", quest: { unchecked: "reading CI's typecheck job threw" } });
        expect(again).toEqual(loosens);
      }),
      options,
    );
  });

  it("property: red sends the quest to the step it names with every error line, as a send back", () => {
    const to = fc.constantFrom("tests" as const, "build" as const);
    fc.assert(
      fc.property(sha, to, lines, (head, step, ls) => {
        const [m] = reviewed(head);
        const [sent, cmds] = answered(m, { _tag: "red", to: step, lines: ls });
        expect(sent).toMatchObject({ phase: "stepping", step, quest: { unchecked: null } });
        expect(sent.quest.window.at(-1)).toBe("send");
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.step_run.make({}), step })]);

        if (cmds[0]?._tag === "step_run") {
          for (const l of ls) {
            expect(cmds[0].note).toContain(l);
          }
        }
      }),
      options,
    );
  });

  it("scenario: a red typecheck that fills the intensity window stops the quest (a quest stops at its budget, or when its steps keep failing close together)", () => {
    // 2 in 5 here, so one earlier send and the red one trip it.
    const tight = makeMachine({ ...limits(16), intensity: { count: 2, within: 5 } });
    const [m] = reviewed(pipe("a", Str.repeat(40)), 1, tight);
    expect(m.phase).toBe("typechecking");
    const red = { _tag: "red", to: "build", lines: ["a.ts(1,1): error TS1: x"] };
    const [stopped, cmds] = answered(m, red, tight);
    expect(cmds).toEqual([]);
    expect(stopped).toMatchObject({ phase: "over", end: { kind: "ask", stop: { _tag: "intensity" } } });
  });

  it("scenario: after a red one, the next merge-ready review pushes again and reads CI at the new head", () => {
    const first = pipe("a", Str.repeat(40));
    const second = pipe("b", Str.repeat(40));
    const [m] = reviewed(first);
    let [back] = answered(m, { _tag: "red", to: "build", lines: ["a.ts(1,1): error TS1: x"] });
    expect(back).toMatchObject({ phase: "stepping", step: "build" });
    // SAFETY: `step_run_ok` reads only `m.value`, here a done Line at the second head;
    // no cell in chain.ts reads the `cmd` a real answer also carries.
    [back] = machine.update.step_run_ok(back, {
      ...Tag.cases.step_run_ok.make({}),
      value: line("done", second),
    } as never);
    [back] = hostSkipped(machine, [back, []]);

    // SAFETY: `step_run_ok` reads only `m.value`, here the review's done Line at the second
    // head; no cell in chain.ts reads the `cmd` a real answer also carries.
    const [opening, opens] = machine.update.step_run_ok(back, {
      ...Tag.cases.step_run_ok.make({}),
      value: line("done", second),
    } as never);

    expect(opening.phase).toBe("opening");
    expect(opens).toEqual([expect.objectContaining({ ...Tag.cases.pr_open.make({}), head: second })]);

    // SAFETY: `pr_open_ok` reads only `m.value`, here the PR already open; no
    // cell in chain.ts reads the `cmd` a real answer also carries.
    const [, reads] = machine.update.pr_open_ok(opening, {
      ...Tag.cases.pr_open_ok.make({}),
      value: { pr: 7, detail: "existing" },
    } as never);

    expect(reads).toEqual([expect.objectContaining({ ...Tag.cases.typecheck_read.make({}), pr: 7, head: second })]);
  });

  // Plant (slice 2, R11): let a pull request that was not marked ready, or whose review record was refused, go on to CI's typecheck and so to the queue.
  it("scenario: an open that names no pull request (the review record was refused, or the pull request was not marked ready) ends the quest stuck with its reason, and asks for no typecheck, no loosening and no landing", () => {
    const [m] = merged("a".repeat(40));

    // SAFETY: `pr_open_ok` reads only `m.value`, here no pull request and the reason; no cell
    // in chain.ts reads the `cmd` a real answer also carries.
    const [over, cmds] = machine.update.pr_open_ok(m, {
      ...Tag.cases.pr_open_ok.make({}),
      value: { pr: null, detail: "the review record was refused" },
    } as never);

    expect(over.phase).toBe("over");
    expect(cmds).toEqual([]);
    expect(over).toMatchObject({ end: { kind: "stuck", reason: "the review record was refused" } });
  });

  it("scenario: a typecheck answer outside the typecheck phase changes nothing", () => {
    const [idle] = machine.init(null, undefined);
    const [same, cmds] = answered(idle, { _tag: "green" });
    expect(same).toBe(idle);
    expect(cmds).toEqual([]);
  });
});

describe("T590 loosening.sh runs after review and before the merge queue, today's tooling", () => {
  const machine = makeMachine(limits(16));

  // A quest whose review said merge-ready and whose PR is open: the loosening Cmd is next.
  const opened = (pr: number, head: string) => {
    const [idle] = machine.init(null, undefined);
    let [m] = machine.update.start(idle, { ...Tag.cases.start.make({}), step: "tests" });

    for (const _ of QUEST_STEPS) {
      [m] = hostSkipped(
        machine,
        // SAFETY: `step_run_ok` reads only `m.value`, here each step's done Line; no
        // cell in chain.ts reads the `cmd` a real answer also carries.
        machine.update.step_run_ok(m, { ...Tag.cases.step_run_ok.make({}), value: line("done", head) } as never),
      );
    }

    return typechecked(
      machine,
      // SAFETY: `pr_open_ok` reads only `m.value`, here PR `pr` opened; no cell
      // in chain.ts reads the `cmd` a real answer also carries.
      machine.update.pr_open_ok(m, { ...Tag.cases.pr_open_ok.make({}), value: { pr, detail: "opened" } } as never),
    );
  };

  const pr = fc.integer({ min: 1, max: 99_999 });

  const hits = fc
    .array(word, { minLength: 1, maxLength: 5 })
    .map((ws) => Arr.map(ws, (w) => `a.test.ts: removed law: ${w}`));

  it("an open PR runs loosening.sh on the reviewed head before anything is queued", () => {
    fc.assert(
      fc.property(pr, sha, (n, head) => {
        const [m, cmds] = opened(n, head);
        expect(m).toMatchObject({ phase: "loosening", pr: n });
        expect(cmds).toEqual([expect.objectContaining({ ...Tag.cases.loosen.make({}), pr: n, head })]);
      }),
      options,
    );
  });

  it("zero hits goes on to the queue; any hit parks as ask (exit 20) with every hit; any other exit is stuck (exit 30)", () => {
    fc.assert(
      fc.property(pr, sha, hits, fc.integer({ min: -1, max: 255 }), (n, head, list, code) => {
        const [m] = opened(n, head);

        // SAFETY: `loosen_ok` reads only `m.value`, here exit 0 with no hit; no
        // cell in chain.ts reads the `cmd` a real answer also carries.
        const [clean, landCmds] = machine.update.loosen_ok(m, {
          ...Tag.cases.loosen_ok.make({}),
          value: { code: 0, text: "loosening: 0 hits in 2 exam files" },
        } as never);

        expect(clean).toMatchObject({ phase: "landing", pr: n });
        expect(landCmds).toEqual([expect.objectContaining({ ...Tag.cases.land.make({}), pr: n })]);

        // SAFETY: `loosen_ok` reads only `m.value`, here exit 1 with the generated hit
        // lines; no cell in chain.ts reads the `cmd` a real answer also carries.
        const [hit, none] = machine.update.loosen_ok(m, {
          ...Tag.cases.loosen_ok.make({}),
          value: { code: 1, text: Arr.join(list, "\n") },
        } as never);

        expect(none).toEqual([]);
        expect(hit).toMatchObject({ phase: "over", end: { kind: "ask" } });

        if (hit.phase === "over") {
          expect(exitOf(hit.end)).toBe(20);

          for (const h of list) {
            expect(hit.end.reason).toContain(h);
          }
        }

        const other = code === 0 || code === 1 ? 2 : code;

        // SAFETY: `loosen_ok` reads only `m.value`, here an exit code other than 0 or 1;
        // no cell in chain.ts reads the `cmd` a real answer also carries.
        const [broke, nothing] = machine.update.loosen_ok(m, {
          ...Tag.cases.loosen_ok.make({}),
          value: { code: other, text: "loosening: bad ref" },
        } as never);

        expect(nothing).toEqual([]);
        expect(broke).toMatchObject({ phase: "over", end: { kind: "stuck" } });
        expect(looseningEnd(n, { code: other, text: "x" })?.kind).toBe("stuck");

        // SAFETY: `loosen_err` reads nothing off its Msg, so this unknown error steps it as any
        // would; no cell in chain.ts reads the `cmd` a real answer also carries.
        const [threw] = machine.update.loosen_err(m, {
          ...Tag.cases.loosen_err.make({}),
          error: { _tag: "unknown" },
        } as never);

        expect(threw).toMatchObject({ phase: "over", end: { kind: "stuck" } });
      }),
      options,
    );
  });

  it("scenario: a loosening answer outside the loosening phase changes nothing", () => {
    const [idle] = machine.init(null, undefined);

    // SAFETY: `loosen_ok` reads only `m.value`, here a clean exit while the quest is
    // idle; no cell in chain.ts reads the `cmd` a real answer also carries.
    const [same, cmds] = machine.update.loosen_ok(idle, {
      ...Tag.cases.loosen_ok.make({}),
      value: { code: 0, text: "" },
    } as never);

    expect(same).toBe(idle);
    expect(cmds).toEqual([]);
  });
});

describe("T341 the pull request's steps table, today's tooling", () => {
  it("one row per step with its list dollars by run, and a total", () => {
    const rows = stepsTable("/nonexistent/rows.jsonl", [
      { step: "tests", outcome: "done", box: "l-tests1", run: "t1-tests" },
      { step: "build", outcome: "done", box: "l-build1", run: "t1-build" },
    ]);

    expect(rows).toHaveLength(5);
    expect(rows[2]).toContain("| tests | l-tests1 | done |");
    expect(rows.at(-1)).toBe("| total | | | 0.00 |");
  });

  it("property: --claude wins a step, --codex-exec comes next, ACP Codex is the rest, and mutation stays on its agent", () => {
    fc.assert(
      fc.property(fc.constantFrom(...STEPS), fc.subarray([...STEPS]), fc.subarray([...STEPS]), (step, claude, exec) => {
        const agent = stepAgent(step, new Set(claude), new Set(exec));

        const want =
          step === "mutation"
            ? MUTATION_AGENT
            : claude.includes(step)
              ? "claude"
              : exec.includes(step)
                ? "codex-exec"
                : "codex";

        expect(agent).toBe(want);
        // Of the chain's steps only the review reads without writing, as on ACP Codex.
        const reads = step === "review";
        expect(stepProvider("codex-exec", step)).toBe(reads ? "codex-exec-read" : "codex-exec");
        expect(stepProvider("codex", step)).toBe(reads ? "codex-read" : "codex");
      }),
      options,
    );
  });

  it("property: the body names plain codex exec only for steps the quest ran on it", () => {
    fc.assert(
      fc.property(fc.subarray([...STEPS]), fc.subarray([...STEPS]), fc.subarray([...STEPS]), (ran, claude, exec) => {
        const text = providers(ran, new Set(claude), new Set(exec));

        const onExec = Arr.filter(
          STEPS,
          (s) => s !== "mutation" && ran.includes(s) && exec.includes(s) && !claude.includes(s),
        );

        expect(pipe(text, Str.includes("plain codex exec"))).toBe(onExec.length > 0);
      }),
      options,
    );
  });

  // Mutation testing runs on a schedule against main, not in a pull request: a quest that ran no mutation step claims none. Plants: always name mutation; name a
  // Claude step that never ran.
  it("property: the body names Claude only for steps the quest ran on it, mutation only when it ran", () => {
    fc.assert(
      fc.property(fc.subarray([...STEPS]), fc.subarray([...STEPS]), (ran, claude) => {
        const text = providers(ran, new Set(claude));
        expect(pipe(text, Str.startsWith("Codex in a box"))).toBe(true);
        expect(pipe(text, Str.includes("mutation"))).toBe(ran.includes("mutation"));

        for (const s of QUEST_STEPS) {
          expect(pipe(text, Str.includes(s))).toBe(ran.includes(s) && claude.includes(s));
        }
      }),
      options,
    );
  });
});

describe("T341 the chain record is a Schema value, today's tooling", () => {
  it("a step's record round-trips through encode and decode, before and after the step", () => {
    fc.assert(
      fc.property(step, fc.nat({ max: 20 }), outcome, sha, word, (s, round, o, head, reason) => {
        const started = {
          round,
          step: s,
          note: reason,
          startedAt: "t",
          endedAt: null,
          line: null,
          judged: null,
        };

        const before = { quest: "l", pr: null, landed: null, steps: [started] };

        const after = {
          ...before,
          pr: 7,
          steps: [
            {
              ...started,
              endedAt: "u",
              line: line(o, head, reason),
              judged: { box: "b", answer: reason },
            },
          ],
        };

        for (const r of [before, after]) {
          expect(
            Schema.decodeUnknownSync(ChainRecord)(JSON.parse(JSON.stringify(Schema.encodeSync(ChainRecord)(r)))),
          ).toEqual(r);
        }
      }),
      options,
    );
  });
});

describe("T341 the judgment agent's typed answer is a move, today's tooling", () => {
  it("send with a step runs that step again with the note; park, or a send with no step, parks", () => {
    expect(judgedMove({ answer: "send", step: "build", note: "fix the law" })).toEqual({
      _tag: "step",
      step: "build",
      note: "the lead's judgment: fix the law",
    });
    expect(judgedMove({ answer: "park", step: null, note: "a decision is needed" })).toEqual({
      _tag: "park",
      reason: "a decision is needed",
    });
    expect(judgedMove({ answer: "send", step: null, note: "" })).toEqual({
      _tag: "park",
      reason: "the judgment agent parked the quest with no why",
    });
  });

  it("the judge Cmd's answer reads back as the move it chose, and an older text by its answer line", () => {
    fc.assert(
      fc.property(questStep, word, (s, note) => {
        const move = { _tag: "step" as const, step: s, note };
        expect(moveFrom(JSON.stringify(move))).toEqual(move);
        expect(moveFrom(JSON.stringify({ _tag: "park", reason: note }))).toEqual({
          _tag: "park",
          reason: note,
        });
        expect(moveFrom(`answer: send ${s} ${note}`)).toEqual(judgedOf(`answer: send ${s} ${note}`));
      }),
      options,
    );
  });
});

describe("T341 a quest started again keeps its earlier rounds, today's tooling", () => {
  // The dry run of 2026-11-10 (ticket 522): `--start review` began at round 1 again and wrote its
  // review over the record of the tests step, which also was round 1.
  // Plants: start every run at round 1; count the steps instead of taking the highest round.
  it("no new round is a round the record already holds", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 40 }), { maxLength: 12 }),
        fc.integer({ min: 1, max: 16 }),
        step,
        (rounds, next, s) => {
          const record = {
            quest: "l",
            pr: null,
            landed: null,
            steps: Arr.map(rounds, (round) => ({
              round,
              step: s,
              note: "",
              startedAt: "t",
              endedAt: null,
              line: null,
              judged: null,
            })),
          };

          expect(rounds).not.toContain(roundsIn(record) + next);
          expect(roundsIn({ ...record, steps: [] })).toBe(0);
        },
      ),
      options,
    );
  });
});

describe("T341 a turn runs through the agents package on the fake adapter, today's tooling", () => {
  const dir = mkdtempSync(join(tmpdir(), "chain-turn-"));
  // Each turn writes its own events file.
  let turns = 0;

  const turn = (script: Agent.FakeScript) =>
    Effect.gen(function* () {
      const fake = Agent.fakeAdapter(() => script);

      const agents = Agent.makeAgents({
        adapters: { claude: fake },
        sessions: Agent.memorySessions(),
        reaper: Agent.noReaper,
      });

      turns += 1;
      const events = join(dir, `${turns}.jsonl`);
      const report = `${events}.md`;

      const turned = yield* runTurn(agents, {
        provider: "claude",
        session: "s",
        folder: dir,
        prompt: "do the step",
        system: "you are the step",
        answer: Answer,
        model: null,
        effort: null,
        minutes: 1,
        events,
        report,
      });

      return {
        turned,
        fake,
        events: readFileSync(events, "utf8"),
        report: readFileSync(report, "utf8"),
      };
    });

  // Vitest awaits the Promise a test hands back: the one place a law's Effect is run.
  const ran = <A>(law: Effect.Effect<A, never, NodeServices.NodeServices>) =>
    law.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

  it("the last message is the report, its JSON object is the typed answer, and every update is one event line", () =>
    ran(
      Effect.gen(function* () {
        const plants = [{ law: "a.test.ts:3", plant: "a.ts:9 drops the row", result: "red" }];
        const said = `The laws are green.\n${Formatter.formatJson({ verb: "done", to: null, reason: "all green", laws: null, plants })}`;

        const { turned, fake, events, report } = yield* turn({
          raws: [
            { _tag: "tool", id: "t1", title: "pnpm test", status: "in_progress" },
            { _tag: "tool", id: "t1", title: "pnpm test", status: "completed" },
            { _tag: "said", text: said },
            { _tag: "tokens", tokens: { input: 100, cached: 40, output: 10 }, whole: true },
            { _tag: "ended", stop: "end_turn", structured: undefined, usd: 0.5, requests: 2 },
          ],
        });

        expect(report).toBe(said);
        expect(turned._tag).toBe("ended");

        if (turned._tag !== "ended") {
          return;
        }

        expect(turned.answer).toEqual({ verb: "done", to: null, reason: "all green", laws: null, plants });
        expect(turned.spent).toEqual({
          input: 100,
          cached: 40,
          output: 10,
          counted: "turn",
          usd: 0.5,
          requests: 2,
          tools: 1,
        });

        // SAFETY: the turn writes one JSON event per line, each a tagged object, and the expect below checks every tag.
        const lines = Arr.map(pipe(events, Str.trim, Str.split("\n")), (l) => JSON.parse(l) as { _tag: string });
        expect(Arr.map(lines, (l) => l._tag)).toEqual(["started", "tool", "tool", "said", "tokens", "ended"]);
        // The prompt reached the adapter with the schema's form appended, and the system prompt named.
        expect(fake.seen.started[0]?.prompt).toContain("do the step");
        expect(fake.seen.started[0]?.system).toEqual({ _tag: "append", text: "you are the step" });
      }),
    ));

  it("a harness that breaks is a failed turn with its reason, never a thrown error", () =>
    ran(
      Effect.gen(function* () {
        const { turned } = yield* turn({ raws: [{ _tag: "said", text: "half" }] });
        expect(turned._tag).toBe("failed");

        if (turned._tag === "failed") {
          expect(turned.reason).toBe("broke");
        }
      }),
    ));

  it("an agent that says nothing fitting ends with a null answer and an empty report", () =>
    ran(
      Effect.gen(function* () {
        const { turned, report } = yield* turn(Agent.saying("no json here"));
        expect(report).toBe("no json here");
        expect(turned._tag === "ended" && turned.answer).toBeNull();
        rmSync(dir, { recursive: true, force: true });
      }),
    ));
});

describe("T341 the field row prices a turn by its provider, today's tooling", () => {
  const spent: Spent = {
    input: 1_000_000,
    cached: 500_000,
    output: 100_000,
    counted: "last",
    usd: 1.25,
    requests: 3,
    tools: 4,
  };

  it("Claude's row takes the SDK's dollars; a Codex row is priced by the table, or not at all", () => {
    expect(listUsd("claude", "sonnet", spent)).toBe(1.25);
    // 500k uncached at $10, 500k cached at $1, 100k out at $50, per million.
    expect(listUsd("codex", "gpt-6-astra", spent)).toBe(5 + 0.5 + 5);
    expect(listUsd("codex", "gpt-unknown", spent)).toBeNull();
    expect(listUsd("codex", "gpt-6-astra", NO_SPENT)).toBeNull();
  });

  it("format: one JSON line in fieldrow.py's shape, with the tokens and a why that says how they were counted", () => {
    // SAFETY: `stepRow` answers one line that `encodeRow` wrote, a JSON object.
    const row = JSON.parse(
      stepRow({
        run: "t1-build",
        ticket: "1",
        step: "build",
        provider: "codex",
        model: "gpt-6-astra",
        effort: "medium",
        outcome: "pass",
        reason: "done.",
        started: DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-09T10:00:00Z")),
        ended: DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-09T10:30:00Z")),
        spent,
        redacted: 0,
      }),
    ) as Record<string, unknown>;

    expect(row).toMatchObject({
      run: "t1-build",
      ticket: "1",
      step: "build",
      role: "hand",
      model: "gpt-6-astra",
      effort: "medium",
      outcome: "pass",
      tokens: null,
      tools: 4,
      minutes: 30,
      costUsd: null,
      listUsd: 10.5,
      billed: 1_100_000,
      inputTokens: 1_000_000,
      cachedTokens: 500_000,
      outputTokens: 100_000,
      billing: "subscription",
      redacted: 0,
    });
    expect(String(row.why)).toContain("ticket 485");
    expect(Rec.keys(row)).toContain("date");
  });

  // Each law is a property that walks the machine, and each plant is run once, never kept: a step's plants go from its answer's JSON object to its field row. Plants run once, both
  // red: stepRow drops `plants`; Answer has no `plants` key.
  it("the plants a step's answer names decode with it and land on its row whole, and a row with none has no plants key", () => {
    const plant = fc.record({ law: fc.string(), plant: fc.string(), result: fc.constantFrom("red", "green") });
    const read = Schema.decodeUnknownSync(Schema.fromJsonString(Answer));
    fc.assert(
      fc.property(fc.option(fc.array(plant, { maxLength: 8 }), { nil: undefined }), fc.string(), (plants, reason) => {
        const answer = read(JSON.stringify({ verb: "done", to: null, reason, laws: null, ...(plants && { plants }) }));
        expect(answer.plants).toEqual(plants);

        // SAFETY: `stepRow` answers one line that `encodeRow` wrote, a JSON object.
        const row = JSON.parse(
          stepRow({
            run: "t1-tests",
            ticket: "1",
            step: "tests",
            provider: "codex",
            model: "gpt-6-astra",
            effort: "medium",
            outcome: "pass",
            reason,
            started: DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-09T10:00:00Z")),
            ended: DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-09T10:30:00Z")),
            spent,
            redacted: null,
            plants: answer.plants,
          }),
        ) as Record<string, unknown>;

        expect(row["plants"]).toEqual(plants);
        expect("plants" in row).toBe(plants !== undefined);
      }),
      options,
    );
  });
});

describe("T675 a quest stops at its budget (a quest stops at its budget, or when its steps keep failing close together), today's tooling", () => {
  const big = 1_000;

  const stepOn = (limit: Limits) => {
    const machine = makeMachine(limit);
    const [idle] = machine.init(null, undefined);

    return { machine, first: machine.update.start(idle, { ...Tag.cases.start.make({}), step: "tests" }) };
  };

  const again = JSON.stringify({ _tag: "step", step: "tests", note: "again" });

  // vector: the sort, reason by reason, read from the stuck rows in the boxes folder on 2026-11-11.
  it("vector: each stuck reason drive writes gets its fault, and an agent's own stuck reads its reason", () => {
    const cases: readonly (readonly [string, string, "tool" | "work"])[] = [
      ["stuck:fetch_failed", "fetch: stepcommit: not_owner: a.test.ts", "tool"],
      ["stuck:agent_failed", "codex contain: Codex's box would need 1188 lines", "tool"],
      ["stuck:box_failed", "box.sh new: stuck base_not_signed", "tool"],
      ["stuck:no_answer", "no answer line in the report", "tool"],
      ["stuck:push_failed", "botpush: rejected", "tool"],
      ["stuck:record_failed", "redact.sh failed", "tool"],
      ["stuck:crash", "Error: boom", "tool"],
      ["stuck:worktree_unreadable", "git worktree list failed", "tool"],
      ["stuck:RetriesExhausted", "agent_cap: 8 agents", "tool"],
      ["stuck:step_said", "mutbox: docker_busy: another Docker box is running (pid 4038); one at a time", "tool"],
      ["stuck:step_said", "both laws test files fail in this sandbox with `listen EPERM 127.0.0.1`", "tool"],
      ["stuck:step_said", "Network is blocked, so `pnpm patch` could not run", "tool"],
      ["stuck:step_said", "cannot verify the required typecheck guard because pgrep cannot list processes", "tool"],
      ["stuck:step_said", "typecheck fails at door.test.ts:2989: string is not assignable to SinkError", "work"],
      ["stuck:step_said", "approved plan ownership must cover both files before stepcommit can commit them", "work"],
      ["stuck:unsigned", "commits check: stale_link 62865b7f step lead; stale_link d1ea03a7 step lead", "tool"],
      ["stuck:unsigned", "commits check: stale_link 62865b7f step lead; and 5 more", "tool"],
      ["stuck:unsigned", "and 5 more", "work"],
      ["stuck:unsigned", "commits check: build_touched_exam a7ff4ee8 next/apps/fabrika/tsconfig.json", "work"],
      ["stuck:unsigned", "commits check: stale_link 62865b7f step lead; build_touched_exam a7ff4ee8 x", "work"],
      ["stuck:timeout", "stopped after 60 minutes", "work"],
      ["stuck:no_commit", "answered done with no commit", "work"],
      ["stuck:leak", "added lines leak, nothing pushed", "work"],
      ["stuck:review_committed", "the review left 2 files changed in its box", "work"],
      ["stuck:something_new", "a stuck name nobody sorted", "work"],
    ];

    for (const [outcome, reason, fault] of cases) {
      expect([outcome, reason, faultFrom(outcome, reason)]).toEqual([outcome, reason, fault]);
    }
  });

  // The holds a commits check names, as `commitsSaid` writes them, and the tail's count walked across
  // each digit boundary (0, 1, 9, 10, 11, 99, 100) and past it. Ticket 724: no law had a tail of 10 or
  // more, so reading only one digit there would count a pure stale-link hold against the budget.
  const hold = fc.record({
    rule: fc.constantFrom("no_exam_list", "build_touched_exam", "broken_chain", "stale_link"),
    sha: fc.stringMatching(/^[0-9a-f]{8}$/),
    step: fc.option(fc.constantFrom("tests", "build", "lead"), { nil: undefined }),
  });

  const tail = fc.option(fc.oneof(fc.constantFrom(0, 1, 9, 10, 11, 99, 100), fc.nat({ max: 100_000 })), {
    nil: undefined,
  });

  it("property: a commits check is the tooling exactly when every hold it names is a stale link, whatever its tail", () => {
    fc.assert(
      fc.property(fc.array(hold, { minLength: 1, maxLength: 5 }), tail, (holds, more) => {
        const named = Arr.map(holds, (h) => `${h.rule} ${h.sha}${h.step === undefined ? "" : ` step ${h.step}`}`);
        const said = [...named, ...(more === undefined ? [] : [`and ${more} more`])];
        const reason = `commits check: ${Arr.join(said, "; ")}`;
        const fault = Arr.every(holds, (h) => h.rule === "stale_link") ? "tool" : "work";
        expect([reason, faultFrom("stuck:unsigned", reason)]).toEqual([reason, fault]);
      }),
      options,
    );
  });

  // Plants: give a send or a done a fault; let a stuck with an odd reason have none.
  it("property: only a stuck outcome has a fault, and every stuck outcome has one of the two", () => {
    fc.assert(
      fc.property(outcome, fc.string({ maxLength: 80 }), (o, reason) => {
        const fault = faultFrom(o, reason);
        expect(fault === null).toBe(!pipe(o, Str.startsWith("stuck")));

        if (fault !== null) {
          expect(FAULTS).toContain(fault);
        }
      }),
      options,
    );
  });

  it("property: a step's mark is send for a send, its fault for a stuck, and pass for anything else", () => {
    fc.assert(
      fc.property(outcome, word, (o, reason) => {
        const l = line(o, "h", reason);
        const mark = markFrom(l);
        const [verb] = Str.split(o, ":");
        expect(mark).toBe(
          Match.value(verb).pipe(
            Match.when("send", () => "send"),
            Match.when("stuck", () => l.fault),
            Match.orElse(() => "pass"),
          ),
        );
      }),
      options,
    );
  });

  // The steps a run may feed, with the mark each makes. None is a done, so the quest never opens a PR.
  // SAFETY: "send", "pass", "tool" and "work" are each one of MARKS (chain.ts), so these only widen a literal.
  const fed = fc.constantFrom(
    { o: "send:tests:step_said", reason: "a law misses a case", mark: "send" as Mark },
    { o: "send:build:step_said", reason: "a law is red", mark: "send" as Mark },
    { o: "ask:lead:question", reason: "which form?", mark: "pass" as Mark },
    { o: "stuck:fetch_failed", reason: "fetch failed", mark: "tool" as Mark },
    { o: "stuck:step_said", reason: "mutbox: docker_busy: another Docker box", mark: "tool" as Mark },
    { o: "stuck:no_commit", reason: "answered done with no commit", mark: "work" as Mark },
  );

  // Plants: count tool stucks; check the window only after a judgment; keep the whole quest, not its
  // last 5; stop at 2 in 5 or 3 in 6.
  it("property: the chain stops at the first step where 3 of the last 5 were sent back or stuck on the work, never on tool stucks", () => {
    fc.assert(
      fc.property(fc.array(fed, { minLength: 1, maxLength: 30 }), (steps) => {
        const { machine, first } = stepOn(limits(big, null, big));
        let [m] = first;
        const marks: Mark[] = [];

        const trips = (i: number) =>
          Arr.filter(marks.slice(Math.max(0, i - 4), i + 1), (k) => k === "send" || k === "work").length >= 3;

        const expected = Arr.findFirstIndex(steps, (_, i) => {
          marks[i] = steps[i]?.mark ?? "pass";

          return trips(i);
        });

        for (const [i, s] of steps.entries()) {
          expect(m.phase).toBe("stepping");
          // SAFETY: `step_run_ok` reads only `m.value`, here the fed step's Line; no
          // cell in chain.ts reads the `cmd` a real answer also carries.
          [m] = machine.update.step_run_ok(m, {
            ...Tag.cases.step_run_ok.make({}),
            value: line(s.o, "", s.reason),
          } as never);

          if (Option.isSome(expected) && i === expected.value) {
            expect(m).toMatchObject({ phase: "over", end: { kind: "ask", stop: { _tag: "intensity" } } });

            return;
          }

          expect(m.phase).not.toBe("over");

          if (m.phase === "judging") {
            // SAFETY: `judge_ok` reads only `m.value`, here the again answer with no dollars;
            // no cell in chain.ts reads the `cmd` a real answer also carries.
            [m] = machine.update.judge_ok(m, {
              ...Tag.cases.judge_ok.make({}),
              value: { text: again, listUsd: 0 },
            } as never);
          }
        }

        expect(expected).toEqual(Option.none());
      }),
      options,
    );
  });

  it("scenario: a stop's question holds the counts, the tool stucks it left out and what was spent", () => {
    const { machine, first } = stepOn(limits(big, null, big));
    let [m] = first;

    const run = [
      line("send:build:step_said", "", "a law is red", 1.5),
      line("stuck:fetch_failed", "", "fetch failed", 0.5),
      // The judgment sent the quest to tests: tests sends build, never itself (that goes to judgment).
      line("send:build:step_said", "", "a law misses a case", 2),
      line("stuck:no_commit", "", "answered done with no commit", 1),
    ];

    for (const l of run) {
      // SAFETY: `step_run_ok` reads only `m.value`, here the run's Line `l`; no
      // cell in chain.ts reads the `cmd` a real answer also carries.
      [m] = machine.update.step_run_ok(m, { ...Tag.cases.step_run_ok.make({}), value: l } as never);

      if (m.phase === "judging") {
        // SAFETY: `judge_ok` reads only `m.value`, here the again answer with its quarter
        // dollar; no cell in chain.ts reads the `cmd` a real answer also carries.
        [m] = machine.update.judge_ok(m, {
          ...Tag.cases.judge_ok.make({}),
          value: { text: again, listUsd: 0.25 },
        } as never);
      }
    }

    expect(m.phase).toBe("over");

    if (m.phase === "over") {
      expect(exitOf(m.end)).toBe(20);
      expect(m.end.stop).toEqual({
        _tag: "intensity",
        count: 3,
        within: 5,
        window: ["send", "tool", "send", "work"],
        steps: 4,
        dollars: 5.25,
      });
      expect(m.end.reason).toBe(
        "intensity: 3 of the last 4 steps were sent back or stuck on the work (2 sent back, 1 stuck on the work; 1 stuck on a tool, not counted; the limit is 3 in 5). Spent so far: 4 steps, $5.25. Answer redo, cut scope or drop (a quest stops at its budget, or when its steps keep failing close together).",
      );
    }
  });

  // Plants: check the backstop after the step starts; count only steps or only dollars; keep MaxSteps
  // over the backstop.
  it("property: with a backstop, the chain stops before the next step or judgment once the quest ran its steps or spent its dollars", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 40 }),
        fc.array(fc.integer({ min: 0, max: 900 }), { minLength: 1, maxLength: 30 }),
        (steps, dollars, cents) => {
          const backstop = { steps, dollars };
          // MaxSteps of 1 would park at once; with a backstop it does not hold.
          const { machine, first } = stepOn(limits(1, backstop, big));
          let [m] = first;
          let spent = 0;

          for (const [i, c] of cents.entries()) {
            spent += c / 100;
            // SAFETY: `step_run_ok` reads only `m.value`, here an ask Line with its cost; no
            // cell in chain.ts reads the `cmd` a real answer also carries.
            [m] = machine.update.step_run_ok(m, {
              ...Tag.cases.step_run_ok.make({}),
              value: line("ask:lead:question", "", "which form?", c / 100),
            } as never);
            const round = i + 1;

            if (round >= steps || spent >= dollars) {
              expect(m).toMatchObject({
                phase: "over",
                end: { kind: "ask", stop: { _tag: "backstop", passed: round >= steps ? "steps" : "dollars" } },
              });

              return;
            }

            expect(m.phase).toBe("judging");
            // SAFETY: `judge_ok` reads only `m.value`, here the again answer with no dollars;
            // no cell in chain.ts reads the `cmd` a real answer also carries.
            [m] = machine.update.judge_ok(m, {
              ...Tag.cases.judge_ok.make({}),
              value: { text: again, listUsd: 0 },
            } as never);
            expect(m.phase).toBe("stepping");
          }
        },
      ),
      options,
    );
  });

  it("property: an estimate line in steps and dollars is read wherever it sits, and the backstop is twice it", () => {
    fc.assert(
      fc.property(
        fc.array(word, { maxLength: 6 }),
        fc.array(word, { maxLength: 6 }),
        fc.integer({ min: 1, max: 200 }),
        fc.integer({ min: 1, max: 500 }),
        (before, after, steps, dollars) => {
          const text = Arr.join([...before, `Estimate: ${steps} steps, $${dollars}, 70% sure`, ...after], "\n");
          expect(estimateIn(text)).toEqual({ steps, dollars });
          expect(backstopFrom({ steps, dollars }, 2)).toEqual({ steps: 2 * steps, dollars: 2 * dollars });
          expect(estimateIn(Arr.join([...before, ...after], "\n"))).toBeNull();
        },
      ),
      options,
    );
  });

  // format: the one form the chain reads; a plan in agent hours alone has no estimate for it.
  it("format: an estimate in hours, or one without steps or dollars, is none", () => {
    expect(estimateIn("## Size\n\nEstimate: 2 agent hours, 70% sure.")).toBeNull();
    expect(estimateIn("Estimate: 12 steps, 70% sure.")).toBeNull();
    expect(estimateIn("Estimate: $15.")).toBeNull();
    expect(estimateIn("We ran 12 steps for $15 last time.")).toBeNull();
    expect(estimateIn("estimate 12 steps and $15.50")).toEqual({ steps: 12, dollars: 15.5 });
  });

  // pinned: chain records on disk from before the quest budget rule carry no fault, no dollars and no stop.
  // Plants: read only `quest`; write the old `lane` key back. The rule that a lane is called a quest: the record keeps its word.
  it("pinned: a chain record written before the quest budget rule still reads, with no fault and no dollars, and its `lane` as `quest`", () => {
    const old = {
      lane: "p14",
      pr: null,
      landed: null,
      steps: [
        {
          round: 1,
          step: "tests",
          note: "",
          startedAt: "2026-11-09T23:36:00.000Z",
          endedAt: "2026-11-09T23:37:00.000Z",
          line: { outcome: "stuck:fetch_failed", head: "", reason: "fetch failed", report: null, box: "b", exit: 30 },
          judged: null,
        },
      ],
    };

    const read = Schema.decodeUnknownSync(ChainRecord)(old);
    expect(read.steps[0]?.line).toMatchObject({ fault: null, listUsd: null });
    expect(read.stop).toBeUndefined();
    expect(read.quest).toBe("p14");
    const written = Schema.encodeSync(ChainRecord)(read);
    expect(written).toMatchObject({ quest: "p14" });
    expect(written).not.toHaveProperty("lane");
  });

  it("property: drive's line gives its fault and dollars, and a line without a fault gets one from its outcome", () => {
    fc.assert(
      fc.property(outcome, word, fc.option(fc.integer({ min: 0, max: 9_999 })), (o, reason, usd) => {
        const fault = faultFrom(o, reason);
        const sent = lineOf(JSON.stringify({ outcome: o, reason, fault, listUsd: usd }), 0);
        expect(sent).toMatchObject({ fault, listUsd: usd });
        expect(lineOf(JSON.stringify({ outcome: o, reason }), 0)).toMatchObject({ fault, listUsd: null });
      }),
      options,
    );
  });

  it("scenario: a backstop's question names the limit it passed and what was spent", () => {
    expect(
      stopReason({
        _tag: "backstop",
        passed: "dollars",
        backstop: { steps: 24, dollars: 30 },
        steps: 9,
        dollars: 31.4,
      }),
    ).toBe(
      "backstop: the quest reached $30.00, its backstop (24 steps, $30.00). Spent so far: 9 steps, $31.40. Answer redo, cut scope or drop (a quest stops at its budget, or when its steps keep failing close together).",
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// R11, the chain half (slice 2 of .kalfa/quests/review-record-PLAN.md): the chain records the review it ran, at the head it pushed, before it lands
// ---------------------------------------------------------------------------------------------------------

const SETTINGS = Schema.decodeSync(Settings.Settings)({
  limits: {
    commits: 1000,
    refs: 1000,
    bytes: 1_000_000,
    files: 1000,
    diff: 10_000_000,
    blob: 10_000_000,
    time: "10 seconds",
    remote: "10 minutes",
    kill: "5 seconds",
    stale: "1 day",
  },
  committer: { name: "Fixture", email: "fixture@example.test" },
});

const SIGNED = Commit.Signature.make({
  name: "Fixture",
  email: "fixture@example.test",
  at: { seconds: 1_700_000_000, offset: "+0000" },
});

const treeFiles = (entries: Readonly<Record<string, string>>) =>
  new Map(
    Object.entries(entries).map(([path, content]) => [
      Schema.decodeSync(Tree.Path)(path),
      { mode: Schema.decodeSync(Tree.Mode)("100644"), content: new TextEncoder().encode(content) },
    ]),
  );

/** Main's tip, a branch commit that adds one file (the head the quest pushed), and another that adds a different one. */
const made = Effect.gen(function* () {
  let store = MemoryRepository.empty;

  const put = Effect.fnUntraced(function* (
    message: string,
    parents: ReadonlyArray<CommitId>,
    files: Record<string, string>,
  ) {
    const tree = yield* Effect.orDie(MemoryRepository.tree(store, treeFiles(files)));

    const commit = yield* MemoryRepository.commit({
      tree: tree.id,
      parents,
      author: SIGNED,
      committer: SIGNED,
      message: `${message}\n`,
    });

    store = yield* Effect.orDie(Effect.fromResult(MemoryRepository.add(tree.store, commit)));

    return commit.id;
  });

  const base = yield* put("base", [], { "base.txt": "base" });
  const head = yield* put("head", [base], { "base.txt": "base", "feature.txt": "the change" });
  const other = yield* put("other", [base], { "base.txt": "base", "feature.txt": "another change" });

  store = yield* Effect.orDie(
    Effect.fromResult(MemoryRepository.point(store, Schema.decodeSync(Ref.RefName)("refs/remotes/origin/main"), base)),
  );

  return { store, head, other };
}).pipe(Effect.provide(Digest.layerWebCrypto));

describe("R11: the chain records its review at the head it pushed, and a refused record stops it before it lands (slice 2)", () => {
  // Plants, each run once and restored: record nothing; record `reviewed` as another head; ignore a refused record (so the chain goes on to land);
  // pass the record no ticket; write the record before the pull request is marked ready.
  effectIt.effect.prop(
    "property: `recordReady` writes one record, a comment and then a status, on the head the review read, with the quest's ticket, and writes nothing when the pull request is closed, holds another change or cannot be read",
    {
      pr: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99_999 })),
      quest: Schema.Literals(["trace-x", "t2338", "a-quest"]),
      ticket: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 }))),
      fault: Schema.Literals(["none", "none", "none", "closed", "otherChange", "readFails"]),
    },
    ({ pr, quest, ticket, fault }) =>
      Effect.gen(function* () {
        const { store, head, other } = yield* made;

        const github = PullRequestsTest.world([
          {
            number: pr,
            head: `fabrikalfa/${quest}`,
            oid: fault === "otherChange" ? other : head,
            state: fault === "closed" ? "CLOSED" : "OPEN",
            draft: false,
          },
        ]);

        const reviews = ReviewsTest.world();

        const layer = Layer.mergeAll(
          PullRequestsTest.layer(github),
          BranchesTest.layer({ branches: [], ahead: {}, empty: [] }),
          PushesTest.layer(PushesTest.remote()),
          ReviewsTest.layer(reviews, fault === "readFails" ? { read: "gh is down" } : {}),
          MemoryRepository.layer(store, SETTINGS).pipe(Layer.provide(Digest.layerWebCrypto)),
        );

        const done = yield* Effect.result(recordReady({ dir: ".", pr, head, quest, ticket })).pipe(
          Effect.provide(layer),
        );

        if (fault !== "none") {
          expect(Result.isFailure(done)).toBe(true);
          expect(reviews.calls).toEqual([]);

          return;
        }

        expect(Result.isSuccess(done) && done.success).toMatchObject({ _tag: "fresh", head, reviewed: head });
        expect(reviews.calls.map((call) => call._tag)).toEqual(["comment", "status"]);
        const [commented, statused] = reviews.calls;
        expect(statused).toMatchObject({ _tag: "status", head, state: "success" });
        expect(statused?._tag === "status" && statused.description).toMatch(
          new RegExp(`^pass v1 reviewed=${head} patch=[0-9a-f]{40}$`),
        );
        expect(commented?._tag === "comment" && commented.body).toContain(
          `"ticket":${ticket === null ? "null" : ticket}`,
        );
      }),
    { arbitrary: { seed: 2346, runs: runsFor({ fast: 60, full: 200 }) } },
  );

  // The world the ready step runs in: the branch has no pull request yet (the chain opens one), a draft, or one that is ready, and one part may be refused.
  const readyWorld = (a: {
    readonly pr: number;
    readonly quest: string;
    readonly ticket: number | null;
    readonly already: "none" | "draft" | "ready";
    readonly fault: "none" | "otherChange" | "readFails" | "pushLeak" | "editFails";
  }) =>
    Effect.gen(function* () {
      const { store, head, other } = yield* made;
      const branch = `fabrikalfa/${a.quest}`;
      const draft = a.already !== "ready";

      const github = PullRequestsTest.world(
        a.already === "none"
          ? []
          : [{ number: a.pr, head: branch, oid: a.fault === "otherChange" ? other : head, state: "OPEN", draft }],
      );

      const reviews = ReviewsTest.world();

      const layer = Layer.mergeAll(
        PullRequestsTest.layer(github, a.fault === "editFails" ? { edit: "gh is down" } : {}),
        BranchesTest.layer({ branches: [], ahead: {}, empty: [] }),
        PushesTest.layer(
          PushesTest.remote(),
          a.fault === "pushLeak" ? { leakGrep: LeakGrepRefused.make({ reason: "leakgrep.sh exited 1" }) } : {},
        ),
        ReviewsTest.layer(reviews, a.fault === "readFails" ? { read: "gh is down" } : {}),
        MemoryRepository.layer(store, SETTINGS).pipe(Layer.provide(Digest.layerWebCrypto)),
      );

      const done = yield* readyAndRecord({
        dir: ".",
        branch,
        head,
        text: { title: "T2338 a quest", body: "## Summary\n\nWords.\n" },
        quest: a.quest,
        ticket: a.ticket,
      }).pipe(Effect.provide(layer));

      return { done, github, reviews, head, draft };
    });

  // Plants, each run once and restored: leave the `recordReady` call out of `readyAndRecord`; let a refused record go on (answer the pull request's number
  // all the same); record before the push and the pull request's words are done, or even when they refused; mark the pull request ready after the record;
  // read a refused push as ready (answer the open pull request's number after it).
  effectIt.effect.prop(
    "property: the ready step pushes the head and readies the pull request, then records the review at that head, and answers no pull request (so the quest stops there, before CI and the queue) when the push, the words or the record is refused, with no record asked after a refusal before it",
    {
      pr: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99_999 })),
      quest: Schema.Literals(["trace-x", "t2338", "a-quest"]),
      ticket: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 }))),
      already: Schema.Literals(["none", "draft", "ready"]),
      fault: Schema.Literals(["none", "none", "none", "otherChange", "readFails", "pushLeak", "editFails"]),
    },
    ({ pr, quest, ticket, already, fault }) =>
      Effect.gen(function* () {
        const { done, github, reviews, head, draft } = yield* readyWorld({ pr, quest, ticket, already, fault });

        // A pull request the chain opens itself is opened at the head it pushed, so no other change can stand on it.
        const stops = fault !== "none" && !(already === "none" && fault === "otherChange");
        const number = already === "none" ? 1 : pr;

        // The answer names the pull request only when every part went through; a stop names why.
        expect(done.pr).toBe(stops ? null : number);
        expect(done.detail.length).toBeGreaterThan(0);
        expect(stops || done.detail === (already === "none" ? "opened" : "existing")).toBe(true);

        // A record is written only when the push and the words went through and the record itself is fine; none is even asked before that.
        expect(reviews.calls.map((call) => call._tag)).toEqual(stops ? [] : ["comment", "status"]);

        // The record sits on the head the review read, and names the quest's ticket.
        const [commented, statused] = reviews.calls;
        expect(stops || (statused?._tag === "status" && statused.head === head)).toBe(true);
        expect(
          stops || (commented?._tag === "comment" && commented.body.includes(`"ticket":${ticket ?? "null"}`)),
        ).toBe(true);
        expect(reviews.reads.length > 0).toBe(fault !== "pushLeak" && fault !== "editFails");

        // The pull request is readied (a draft only) once the words are in, whether or not the record is then refused; a refused push readies nothing.
        const readied = github.calls.filter((call) => call._tag === "ready");
        expect(readied.length).toBe(draft && fault !== "pushLeak" && fault !== "editFails" ? 1 : 0);
      }),
    { arbitrary: { seed: 2347, runs: runsFor({ fast: 120, full: 300 }) } },
  );

  // Scenario: a pull request is already open and the push is refused (the leak grep) or the words are. Whatever the generator draws, these four always
  // run: the ready step answers no pull request (not the open one's number), asks for no record (not even a read of the statuses before the push), and
  // marks nothing ready. Plants: record before the push when a pull request is open; read a refused push as ready (answer the open one's number).
  for (const already of ["draft", "ready"] as const) {
    for (const fault of ["pushLeak", "editFails"] as const) {
      effectIt.effect(
        `scenario: with a ${already} pull request open and ${fault}, the ready step answers no pull request and records nothing`,
        () =>
          Effect.gen(function* () {
            const { done, github, reviews } = yield* readyWorld({
              pr: 41,
              quest: "t2338",
              ticket: 2338,
              already,
              fault,
            });

            expect(done.pr).toBeNull();
            expect(done.detail).toContain("not marked ready");
            expect(reviews.calls).toEqual([]);
            expect(reviews.reads).toEqual([]);
            expect(github.calls.filter((call) => call._tag === "ready")).toEqual([]);
          }),
      );
    }
  }

  // Plants: read a ticket with a letter, a space or a sign in it as a number; read none (a digit string) as no ticket; read a leading zero as no ticket.
  effectIt.effect.prop(
    "property: a quest's ticket is its number when it is only digits, and no ticket otherwise",
    {
      n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99_999 })),
      bad: Schema.Literals(["", "12a", "a12", " 7", "7 ", "-3", "+3", "1.5", "7\n", "٣"]),
    },
    ({ n, bad }) =>
      Effect.sync(() => {
        expect(ticketNumber(String(n))).toBe(n);
        expect(ticketNumber(bad)).toBeNull();
      }),
    { arbitrary: { seed: 2348, runs: runsFor({ fast: 60, full: 200 }) } },
  );
});
