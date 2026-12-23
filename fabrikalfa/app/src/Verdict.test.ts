import { expect, it } from "@effect/vitest";
import { Build, BuildHost, Errors, Fact, Settings, Slots } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import * as ci from "@kalfa/fabrika/ci";
import { CommitId } from "@kalfa/git/CommitId";
import { Ledger, StorageFailed, EntryId } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { DateTime, Effect, Equal, Option, Redacted, Result, Schema } from "effect";

import { buildRepository, buildsOf, type Standing, values } from "./Builds.test-support.ts";
import { judge, provenBuild, select, shorten } from "./Verdict.ts";

const normal = Build.PriorityClass.make("normal");
const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
// The host answers only evidence that decodes, as its store does.
const decode = (raw: unknown): Parameters<typeof judge>[0]["evidence"] =>
  Schema.is(Local.Evidence)(raw)
    ? Result.succeed(Option.some(raw))
    : Result.fail(new Errors.HostError());

it.prop(
  "L3 only complete evidence for the saved rule and exact commit can settle a check",
  {
    commit: CommitId,
    suffix: Schema.Int,
    code: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 255 })),
  },
  ({ commit, suffix, code }) => {
    const other = CommitId.make((commit[0] === "1" ? "2" : "1") + commit.slice(1));
    const build = Build.buildFor(Build.RequestId.make("build" + suffix));
    const names = [
      Build.JobName.make("test" + suffix),
      Build.JobName.make("lint"),
      Build.JobName.make("optional"),
    ] as const;
    const rule = names.map((name, index) => ({ name, counts: index !== 2 }));
    const request = { build, commit, jobs: names };
    for (const failures of [[], [2], [0], [1], [0, 1], [0, 1, 2]]) {
      const jobs = Build.Report.make(
        Object.fromEntries(
          names.map((name, i) => [name, failures.includes(i) ? "failed" : "passed"]),
        ),
      );
      const outcomes = Object.fromEntries(
        names.map((name, i) => [name, { _tag: "Exited", code: failures.includes(i) ? code : 0 }]),
      );
      const required = failures.filter((i) => i !== 2);
      const ending = new (required.length ? Build.Failed : Build.Passed)({
        commit,
        build,
        jobs,
        class: Build.PriorityClass.make("normal"),
      });
      const state = new BuildHost.HostEnded({ build, jobs, at: DateTime.makeUnsafe(1) });
      const good = { request, actual: commit, outcomes, state };
      const read = (data: unknown, bytes = 1000, jobs = rule) => {
        const why = bytes - bytesOf({ _tag: "failed", why: "" }) + bytesOf("");
        const judged = judge({ build: ending, evidence: decode(data), jobs, bytes: why });
        return judged._tag === "Settled" ? judged.outcome : undefined;
      };
      expect(read(good)).toEqual(
        required.length
          ? { _tag: "failed", why: required.map((i) => names[i] + " exit " + code).join(", ") }
          : { _tag: "passed", commit },
      );
      if (failures.length === 0) {
        const optional = names[2];
        // A different optional exit changes neither verdict. Both reports
        // are complete and internally valid, but describe different runs.
        expect(
          read({
            ...good,
            outcomes: { ...outcomes, [optional]: { _tag: "Exited", code } },
            state: new BuildHost.HostEnded({
              build,
              at: state.at,
              jobs: { ...jobs, [optional]: "failed" },
            }),
          }),
        ).toBeUndefined();
      }
      if (required.length === 2) {
        const size = Buffer.byteLength(JSON.stringify(read(good)));
        for (const bytes of [size - 1, size, size + 1]) {
          const short = read(good, bytes);
          expect(short).toMatchObject({ _tag: "failed", why: expect.stringContaining(names[0]) });
          expect(Buffer.byteLength(JSON.stringify(short))).toBeLessThanOrEqual(bytes);
          if (bytes >= size) expect(short).toEqual(read(good));
        }
      }
      for (const change of [
        { actual: other },
        { actual: undefined },
        { request: { ...request, commit: other }, actual: other },
        { request: { ...request, jobs: names.toReversed() } },
        { request: { ...request, build: "wrong" } },
        { outcomes: {} },
        { outcomes: { ...outcomes, extra: outcomes[names[0]] } },
        { state: new BuildHost.HostRunning({ build, at: state.at }) },
        { state: new BuildHost.HostEnded({ build, at: state.at, jobs: {} }) },
      ])
        expect(read({ ...good, ...change })).toBeUndefined();
      if (failures.length === 1 && failures[0] === 2)
        expect(
          read(
            good,
            1000,
            rule.map((job) => ({ ...job, counts: true })),
          ),
        ).toEqual({ _tag: "failed", why: "optional exit " + code });
    }
  },
  { arbitrary: { runs: runsFor({ fast: 5, full: 30 }) } },
);

/** The row a room shows for a failed check. */
const rowOf = (why: string) => Program.wordsFrom(ci.declaration, { name: "failed", data: { why } });

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const exited = (code: number) => ({ _tag: "Exited", code }) as const;
const at = DateTime.makeUnsafe(1);

// Plant: take a build with a note for one that contradicts CI's record.
it.prop(
  "R5 a note on a running build changes no verdict, wherever CI's record of the build stands",
  { commit: CommitId, reason: Local.Trouble },
  ({ commit, reason }) => {
    const build = Build.buildFor(Build.RequestId.make("one"));
    const lint = Build.JobName.make("lint");
    const base = { build, commit, class: normal };
    const report = Build.Report.make({ [lint]: "passed" });
    const running = {
      request: { build, commit, jobs: [lint] },
      outcomes: {},
      state: new BuildHost.HostRunning({ build, at }),
    };
    const judged = (evidence: object, of: Build.Build) =>
      judge({
        build: of,
        evidence: decode(evidence),
        jobs: [{ name: lint, counts: true }],
        bytes: 1000,
      });
    const waits = (note: object) => ({ ...running, note });
    const dead = {
      ...running,
      actual: commit,
      outcomes: { [lint]: { _tag: "Signaled", signal: "SIGKILL" } },
    };
    for (const [noted, plain] of [
      [waits({ _tag: "NotStarted", job: lint, reason }), running],
      [waits({ _tag: "NoAnswer", job: lint, reason }), running],
      [waits({ _tag: "NoCommand", job: lint }), running],
      [waits({ _tag: "ResultLost", job: lint }), running],
      [{ ...dead, note: { _tag: "Killed", job: lint, signal: "SIGKILL" } }, dead],
    ] as const)
      for (const [of, expected] of [
        [new Build.Waiting(base), { _tag: "Pending" }],
        [new Build.Running(base), { _tag: "Pending" }],
        [new Build.Passed({ ...base, jobs: report }), { _tag: "Unreadable", reason: "disagrees" }],
        [
          new Build.Canceled({ ...base, canceler: "person" }),
          { _tag: "Unreadable", reason: "disagrees" },
        ],
      ] as const) {
        expect(judged(noted, of)).toEqual(expected);
        expect(judged(plain, of)).toEqual(expected);
      }
  },
  { arbitrary: { runs: runsFor({ fast: 10, full: 100 }) } },
);

it.prop(
  "O2 only a finished build whose own evidence agrees settles, and every other state keeps its name",
  { commit: CommitId, code: between(1, 255), account: Schema.optionalKey(Schema.NonEmptyString) },
  ({ commit, code, account }) => {
    const other = CommitId.make((commit[0] === "1" ? "2" : "1") + commit.slice(1));
    const build = Build.buildFor(Build.RequestId.make("one"));
    const next = Build.buildFor(Build.RequestId.make("two"));
    const names = [
      Build.JobName.make("lint"),
      Build.JobName.make("tests"),
      Build.JobName.make("optional"),
    ] as const;
    const [lint, tests, optional] = names;
    const jobs = names.map((name) => ({ name, counts: name !== optional }));
    const base = { build, commit, class: normal };
    for (const failed of [false, true]) {
      const report = Build.Report.make({
        [lint]: "passed",
        [tests]: failed ? "failed" : "passed",
        [optional]: "failed",
      });
      const outcomes = {
        [lint]: exited(0),
        [tests]: exited(failed ? code : 0),
        [optional]: exited(code),
      };
      const request = { build, commit, jobs: names };
      const canceled = new BuildHost.HostCanceled({ build, at, ...(account ? { account } : {}) });
      const ended = {
        request,
        actual: commit,
        outcomes,
        state: new BuildHost.HostEnded({ build, at, jobs: report }),
      };
      const running = {
        request,
        outcomes: {},
        state: new BuildHost.HostRunning({ build, at }),
      };
      const states = {
        waiting: new Build.Waiting(base),
        running: new Build.Running(base),
        finished: new (failed ? Build.Failed : Build.Passed)({ ...base, jobs: report }),
        canceled: new Build.Canceled({ ...base, canceler: "person" }),
      };
      const answers = {
        broken: Result.fail(new Errors.HostError()),
        none: Result.succeed(Option.none()),
        running: decode(running),
        finished: decode(ended),
        canceled: decode({
          ...running,
          ...(account ? { cancelAccount: account } : {}),
          state: canceled,
        }),
      };
      const see = (state: keyof typeof states, evidence: Parameters<typeof judge>[0]["evidence"]) =>
        judge({ build: states[state], evidence, jobs, bytes: 1000 });
      const pending = { _tag: "Pending" };
      const damaged = { _tag: "Unreadable", reason: "damaged" };
      const disagrees = { _tag: "Unreadable", reason: "disagrees" };
      const missing = { _tag: "Missing", jobs: [lint, tests] };
      const settled = {
        _tag: "Settled",
        outcome: failed
          ? { _tag: "failed", why: "tests exit " + code }
          : { _tag: "passed", commit },
      };
      const stopped = {
        _tag: "Settled",
        outcome: { _tag: "canceled", account: account ?? null },
      };
      const table = {
        waiting: [pending, pending, pending, pending, pending],
        running: [damaged, missing, pending, pending, pending],
        finished: [damaged, missing, disagrees, settled, disagrees],
        canceled: [damaged, missing, disagrees, disagrees, stopped],
      };
      for (const state of ["waiting", "running", "finished", "canceled"] as const)
        for (const [i, answer] of (
          ["broken", "none", "running", "finished", "canceled"] as const
        ).entries())
          expect(see(state, answers[answer]), state + " with " + answer).toEqual(table[state][i]);

      // Today only lint counts. A wider build passes by that rule, though CI's own said it failed.
      expect(
        judge({
          build: states.finished,
          evidence: answers.finished,
          jobs: names.map((name) => ({ name, counts: name === lint })),
          bytes: 1000,
        }),
      ).toEqual({ _tag: "Settled", outcome: { _tag: "passed", commit } });

      // Each of these decodes, so only the comparison with CI's record can refuse it.
      const swapped = { ...report, [optional]: "passed" } as const;
      for (const wrong of [
        { ...ended, request: { ...request, commit: other }, actual: other },
        {
          ...ended,
          request: { ...request, build: next },
          state: new BuildHost.HostEnded({ build: next, at, jobs: report }),
        },
        { ...ended, request: { ...request, jobs: names.toReversed() } },
        {
          ...ended,
          outcomes: { ...outcomes, [optional]: exited(0) },
          state: new BuildHost.HostEnded({ build, at, jobs: Build.Report.make(swapped) }),
        },
      ]) {
        const evidence = decode(wrong);
        expect(Result.isSuccess(evidence)).toBe(true);
        expect(see("finished", evidence)).toEqual(disagrees);
      }

      // Hide a required job. The passes above, of another commit and of another build, are not its proof.
      for (const hidden of [lint, tests]) {
        const { [hidden]: _report, ...less } = report;
        const { [hidden]: _outcome, ...rest } = outcomes;
        const state = new BuildHost.HostEnded({ build, at, jobs: Build.Report.make(less) });
        for (const change of [{ state }, { outcomes: rest }, { state, outcomes: rest }]) {
          expect(see("finished", decode({ ...ended, ...change }))).toEqual(damaged);
          // Even a host that let such evidence through, to a CI that kept the same report.
          const judged = judge({
            build: new (failed ? Build.Failed : Build.Passed)({
              ...base,
              jobs: "state" in change ? state.jobs : report,
            }),
            evidence: Result.succeed(Option.some({ ...ended, ...change })),
            jobs,
            bytes: 1000,
          });
          expect(judged._tag).not.toBe("Settled");
        }
      }
    }
  },
  { arbitrary: { runs: runsFor({ fast: 10, full: 100 }) } },
);

const kinds = ["equal", "wider", "reversed", "uncounted", "narrower"] as const;
it.prop(
  "O3 the newest build of the commit that ran every job counting today answers, by today's rule",
  {
    commits: Schema.Tuple([CommitId, CommitId]).check(
      Schema.makeFilter(([a, b]: readonly [string, string]) => a !== b),
    ),
    required: between(2, 4),
    builds: Schema.Array(Schema.Struct({ mine: Schema.Boolean, kind: Schema.Literals(kinds) })),
  },
  ({ commits: [commit, other], required, builds }) => {
    const job = (name: string, counts: boolean) => ({ name: Build.JobName.make(name), counts });
    const counting = Array.from({ length: required }, (_, i) => job("job" + i, true));
    const today = [counting[0]!, job("optional", false), ...counting.slice(1)] as const;
    const lists = {
      equal: today,
      wider: [job("extra", true), ...today],
      reversed: today.toReversed(),
      // Asked for and run, though its own rule did not count it then.
      uncounted: [...counting.slice(1), { ...counting[0]!, counts: false }],
      narrower: today.slice(1),
    };
    let slots = Slots.Slots.empty({
      classes: [normal],
      slots: Settings.SlotCount.make(1),
      jobs: today,
      conflicts: Settings.ConflictLimit.make(1),
    });
    let expected: string | undefined;
    for (const [i, { mine, kind }] of builds.entries()) {
      const request = Build.RequestId.make("build" + i);
      const fact = Schema.decodeUnknownSync(Fact.Requested)({
        _tag: "Requested",
        request,
        commit: mine ? commit : other,
        class: normal,
        jobs: lists[kind],
      });
      slots = Result.getOrThrow(slots.apply(fact)).slots;
      if (mine && kind !== "narrower") expected = Build.buildFor(request);
    }
    const found = Option.getOrUndefined(select(slots, commit, today));
    expect(found?.build).toBe(expected);
    if (!found) return;
    const { kind } = builds[Number(expected!.slice("build:build".length))]!;
    expect(found.commit).toBe(commit);
    expect(found.jobs).toEqual(
      lists[kind].map(({ name }) => ({
        name,
        counts: counting.some((each) => each.name === name),
      })),
    );
    expect(Equal.equals(select(slots, commit, lists.reversed), Option.some(found))).toBe(true);
  },
  { arbitrary: { runs: runsFor({ fast: 50, full: 500 }) } },
);

const cut = "(cut, this is the end)\n";
// What a job may print, and what of it a person may be shown.
const pieces: ReadonlyArray<readonly [raw: string, shown: string]> = [
  ["a", "a"],
  ["bc ", "bc "],
  ["\n", "\n"],
  ["\r\n", "\n"],
  ["\t", "\t"],
  ['"', '"'],
  ["\\", "\\"],
  ["é", "é"],
  ["漢", "漢"],
  ["🙂", "🙂"],
  ["\uFFFD", "\uFFFD"],
  ["\u001B[31m", ""],
  ["\u0007", ""],
  ["\u0085", ""],
  ["\uD800", ""],
];
const Log = Schema.Struct({
  kind: Schema.Literals(["lost", "none", "mixed", "line", "lines"]),
  picks: Schema.Array(between(0, pieces.length - 1)).check(
    Schema.isMinLength(20),
    Schema.isMaxLength(60),
  ),
});
const write = ({ kind, picks }: typeof Log.Type) => {
  const drawn = kind === "none" || kind === "lost" ? [] : picks.map((n) => pieces[n]!);
  const text = (side: 0 | 1) => {
    const all = drawn.map((piece) => piece[side]);
    if (kind === "line")
      return all
        .join("")
        .replace(/[\r\n]/g, "")
        .repeat(20);
    if (kind === "lines") {
      const lines = [...all, ...all, ...all, ...all];
      return lines.map((each, i) => i + each + "\n").join("");
    }
    return all.join("");
  };
  return { raw: text(0), shown: text(1).trimEnd() };
};

it.prop(
  "O5 the why fits its limit, names each failed job and ends with a fair share of their own logs",
  {
    commit: CommitId,
    codes: Schema.Array(between(1, 255)).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
    logs: Schema.Array(Log).check(Schema.isMinLength(6), Schema.isMaxLength(6)),
    room: between(0, 400),
  },
  ({ commit, codes, logs, room }) => {
    const build = Build.buildFor(Build.RequestId.make("one"));
    const names = [
      ...codes.map((_, i) => (i ? "job-" + i : "constructor")),
      "good",
      "optional",
    ].map((name) => Build.JobName.make(name));
    const failed = names.slice(0, codes.length);
    const written = new Map(names.map((name, i) => [name, write(logs[i]!)]));
    const outcomes = Object.fromEntries(
      names.map((name, i) => [name, exited(name === "good" ? 0 : (codes[i] ?? 9))]),
    );
    const jobs = Build.Report.make(
      Object.fromEntries(names.map((name) => [name, name === "good" ? "passed" : "failed"])),
    );
    const evidence = {
      request: { build, commit, jobs: names },
      actual: commit,
      outcomes,
      state: new BuildHost.HostEnded({ build, at, jobs }),
    };
    const why = (bytes: number, kept: Record<string, string> | undefined) => {
      const judged = judge({
        build: new Build.Failed({ build, commit, class: normal, jobs }),
        evidence: decode(kept ? { ...evidence, logs: kept } : evidence),
        jobs: names.map((name) => ({ name, counts: name !== "optional" })),
        bytes,
      });
      if (judged._tag !== "Settled" || judged.outcome._tag !== "failed")
        throw new Error(JSON.stringify(judged));
      return judged.outcome.why;
    };
    const raw = Object.fromEntries(
      names.flatMap((name, i) =>
        logs[i]!.kind === "lost" ? [] : [[name, written.get(name)!.raw]],
      ),
    );
    const notes = failed.map((name, i) => name + " exit " + codes[i]);
    const line = notes.join(", ");
    const full = why(1_000_000, raw);
    expect(full).toBe(
      line +
        failed
          .flatMap((name) => {
            const { shown } = written.get(name)!;
            return shown ? ["\n\n" + name + ":\n" + shown] : [];
          })
          .join(""),
    );
    expect(why(1_000_000, undefined)).toBe(line);
    for (const bytes of [
      bytesOf(notes[0]),
      bytesOf(line) - 1,
      bytesOf(line),
      bytesOf(line) + room,
      bytesOf(full) - 1,
      bytesOf(full),
      bytesOf(full) + 1,
    ]) {
      if (bytes < bytesOf(notes[0])) continue;
      const text = why(bytes, raw);
      expect(bytesOf(text)).toBeLessThanOrEqual(bytes);
      expect(text).not.toMatch(/\p{Cs}/u);
      expect(text).not.toMatch(/[^\P{Cc}\t\n]/u);
      if (bytes >= bytesOf(full)) expect(text).toBe(full);
      const [head, ...blocks] = text.split(/\n\n(?=(?:constructor|job-\d|good|optional):\n)/);
      const fits = notes.filter((_, i) => bytesOf(notes.slice(0, i + 1).join(", ")) <= bytes);
      expect(head).toBe(fits.join(", "));
      // W5: the room is told the same jobs by name, and nothing of their exits or logs.
      expect(rowOf(text)).toEqual({
        _tag: "step",
        result: "failed",
        text: "failed " + failed.slice(0, fits.length).join(", "),
      });
      const shares = new Map(failed.map((name) => [name, { tail: "", size: 0 }]));
      for (const block of blocks) {
        const end = block.indexOf(":\n");
        const name = Build.JobName.make(block.slice(0, end));
        const whole = written.get(name)!.shown;
        const rest = block.slice(end + 2);
        // Only a log that lost its start says so.
        const said = rest.startsWith(cut);
        const tail = said ? rest.slice(cut.length) : rest;
        expect(said).toBe(tail !== whole);
        expect(shares.get(name)).toEqual({ tail: "", size: 0 });
        shares.set(name, { tail, size: bytesOf("\n\n" + block) - 2 });
        expect(tail).not.toBe("");
        expect(whole.endsWith(tail)).toBe(true);
        // A cut starts a line, or lies inside the one line there is room for.
        const before = whole.slice(0, whole.length - tail.length);
        if (before && !before.endsWith("\n")) expect(tail).not.toContain("\n");
      }
      // A log is cut only when the others got no more room than it did. It may leave unused one
      // line, or its title and one character, and what it leaves goes to another log.
      for (const [name, { tail, size }] of shares) {
        const { shown } = written.get(name)!;
        if (tail === shown || fits.length < notes.length) continue;
        const longest = Math.max(...shown.split("\n").map((each) => bytesOf(each + "\n")));
        const slack = bytesOf("\n\n" + name + ":\n" + cut) + longest + 8;
        for (const share of shares.values())
          expect(share.size).toBeLessThanOrEqual(size + 2 * slack);
      }
      const again = shorten(full, bytes);
      expect(bytesOf(again)).toBeLessThanOrEqual(bytes);
      expect(shorten(again, bytes)).toBe(again);
      if (bytes >= bytesOf(full)) expect(again).toBe(full);
      else if (bytes >= bytesOf(line)) {
        expect(again.startsWith(line)).toBe(true);
        const kept = again.slice(line.length);
        if (kept) {
          expect(kept.startsWith("\n\n" + cut)).toBe(true);
          expect(kept.length).toBeGreaterThan(2 + cut.length);
          expect(full.endsWith(kept.slice(2 + cut.length))).toBe(true);
        }
      }
    }
  },
  { arbitrary: { runs: runsFor({ fast: 100, full: 1000 }) } },
);

// Plant: cut the list without the words, and it is red.
it.each([300, 800])(
  "O5 a saved list of failed jobs that does not fit in %i bytes keeps its end and says it was cut",
  (bytes) => {
    const notes = Array.from({ length: 200 }, (_, n) => "job" + n + " exit 1");
    const line = notes.join(", ");
    const why = shorten(line + "\n\n" + "tests:\nlost", bytes);
    expect(bytesOf(why)).toBeLessThanOrEqual(bytes);
    expect(why.startsWith(cut)).toBe(true);
    expect(why.length).toBeGreaterThan(cut.length);
    expect(line.endsWith(why.slice(cut.length))).toBe(true);
  },
);

const standings = {
  waiting: "waiting",
  running: "waiting",
  passed: "passed",
  failed: "none",
  canceled: "none",
  missing: "waiting",
  unreadable: "waiting",
  "another commit": "waiting",
} as const satisfies Record<Standing, string>;
const sets = {
  fewer: ["lint"],
  equal: ["lint", "tests"],
  more: ["lint", "tests", "docs", "slow"],
} as const;
const [mine, theirs] = ["1", "2"].map((digit) => CommitId.make(digit.repeat(40)));
// Plants: trust that a commit has a passed build; take an older passed build when the newest one failed; take a build with fewer jobs; call a
// build that has not ended none.
it.effect.prop(
  "V7 a build is proven by its evidence alone, for this commit and every job that counts now, and one that is not known yet is waited for",
  {
    builds: Schema.Array(
      Schema.Struct({
        mine: Schema.Literals([true, true, false]),
        standing: Schema.Literals(Object.keys(standings) as [Standing, ...Standing[]]),
        jobs: Schema.Literals(["equal", "more", "fewer"]),
      }),
    ).check(Schema.isMaxLength(3)),
  },
  ({ builds }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const made = buildsOf(ledger);
      const ids: string[] = [];
      for (const { mine: ours, standing, jobs } of builds)
        ids.push(yield* made.add(ours ? mine! : theirs!, standing, sets[jobs]));
      const at = builds.findLastIndex((each) => each.mine && each.jobs !== "fewer");
      const answer = at < 0 ? "none" : standings[builds[at]!.standing];
      const found = yield* provenBuild(
        ledger,
        made.host,
        { repository: buildRepository, values },
        mine!,
      );
      expect(found).toEqual(
        answer === "passed"
          ? { _tag: "passed", build: ids[at], jobs: ["lint", "tests"] }
          : { _tag: answer },
      );
    }).pipe(Effect.provide(Memory.layer())),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 200, full: 3000 }) } },
);

it.effect("V7 vector: a record that does not read, or a ledger that is down, is no answer", () =>
  Effect.gen(function* () {
    const ledger = yield* Ledger;
    const made = buildsOf(ledger);
    yield* made.add(mine!);
    const at = { repository: buildRepository, values };
    const down = {
      ...ledger,
      transaction: () => Effect.fail(new StorageFailed({ cause: Redacted.make("private") })),
    };
    expect(yield* Effect.isFailure(provenBuild(down, made.host, at, mine!))).toBe(true);
    yield* ledger.append("ci/" + buildRepository, EntryId.make("odd"), { type: "Ended", body: {} });
    expect(yield* Effect.isFailure(provenBuild(ledger, made.host, at, mine!))).toBe(true);
  }).pipe(Effect.provide(Memory.layer())),
);
