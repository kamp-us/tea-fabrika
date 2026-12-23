// The queue process: what it copies from the build host to the code host, and when it merges (ticket 4192). The build host's file and the
// code host are real. The expected checks come from a list of what the test told, never from the process, `select` or `judge`.
import { expect, it } from "@effect/vitest";
import { Build, Fact, Settings, Slots } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { Check, type RefRule } from "@kalfa/codehost";
import * as Ref from "@kalfa/git/Ref";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Exit, Option, Result, Schema, type Scope } from "effect";

import { checkHosts } from "./LocalSettings.ts";
import {
  between,
  build,
  commands,
  histories,
  LISTS,
  lint,
  main,
  pick,
  repository,
  rows,
  rule,
  tests,
  type Told,
  world,
} from "./QueueProcess.test-support.ts";
import { judge, select } from "./Verdict.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 25, full: 250 }) } };
const at = (build: number, state: Told["state"], commit = 0): Told => ({
  build,
  commit,
  list: "equal",
  state,
});
const pending = { lint: "Pending", tests: "Pending" };
const none = { lint: "None", tests: "None" };
const passed = { lint: "Passed", tests: "Passed" };

// Plants: the build that ends last wins; jobs of two builds put together; a canceled build read as passed, or passed over for an older one;
// commits with the same files take each other's checks; every job copied.
it.effect.prop(
  "K1 and K4: every commit's checks are those of its newest build asked for every job that counts, and no other commit or job gets one",
  { pieces: histories },
  ({ pieces }) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      const queue = yield* w.start();
      expect(yield* w.all).toEqual([{}, {}, {}]);
      for (const piece of pieces) {
        for (const row of piece) w.tell(row);
        expect(yield* queue.step).toBe("waits");
        expect(yield* w.all).toEqual(w.expected());
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.each([
  { why: "is canceled", state: "canceled", says: none },
  { why: "never ends", state: "running", says: pending },
] as const)(
  "K1 scenario: a passed commit is checked again and that build $why: the old pass does not come back, and one more pass frees it",
  ({ state, says }) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      const queue = yield* w.start();
      const seen = [];
      for (const row of [
        at(0, "running"),
        at(0, "passed"),
        at(1, "running"),
        at(1, state),
        at(2, "running"),
        at(2, "passed"),
      ]) {
        if (row.state !== "running" || !w.told.some(({ build }) => build === row.build))
          w.tell(row);
        yield* queue.step;
        seen.push((yield* w.all)[0]);
      }
      expect(seen).toEqual([pending, passed, pending, says, pending, passed]);
    }).pipe(Effect.scoped),
);

const normal = Build.PriorityClass.make("normal");
const today = [
  { name: lint, counts: true },
  { name: tests, counts: true },
] as const;

// Plant: copy a build that was not asked for every job that counts.
it.effect.prop(
  "K2: the checks say what `ci` itself answers for the same builds",
  { pieces: histories },
  ({ pieces }) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      const queue = yield* w.start();
      let slots = Slots.Slots.empty({
        classes: [normal],
        slots: Settings.SlotCount.make(100),
        jobs: today,
        conflicts: Settings.ConflictLimit.make(1),
      });
      const evidence = new Map<string, typeof Local.Evidence.Type>();
      const keep = (fact: unknown) => {
        slots = Result.getOrThrow(slots.apply(Schema.decodeUnknownSync(Fact.Fact)(fact))).slots;
      };
      for (const row of pieces.flat()) {
        const raw = w.tell(row);
        const id = build(row.build);
        evidence.set(id, Schema.decodeUnknownSync(Schema.toCodecJson(Local.Evidence))(raw));
        if (row.state === "running") {
          keep({
            _tag: "Requested",
            request: "build" + row.build,
            commit: w.commits[row.commit],
            class: normal,
            jobs: LISTS[row.list].map((name) => ({
              name,
              counts: row.list === "other" || name !== "review",
            })),
          });
          keep({ _tag: "Seated", build: id });
        } else if (row.state === "canceled")
          keep({ _tag: "Canceled", build: id, canceler: "person" });
        else keep({ _tag: "Ended", build: id, jobs: raw.state.jobs });
      }
      yield* queue.step;
      const checks = yield* w.all;
      for (const [index, commit] of w.commits.entries()) {
        const found = Option.getOrUndefined(select(slots, commit, today));
        const words = Object.values(checks[index]!);
        if (!found) {
          expect(words).toEqual([]);
          continue;
        }
        const judged = judge({
          build: Option.getOrThrow(slots.build(found.build)),
          evidence: Result.succeed(Option.fromUndefinedOr(evidence.get(found.build))),
          jobs: found.jobs,
          bytes: 1000,
        });
        const says = words.includes("Pending")
          ? "Pending"
          : words.includes("None")
            ? "canceled"
            : words.includes("Failed")
              ? "failed"
              : "passed";
        expect(says).toBe(judged._tag === "Settled" ? judged.outcome._tag : judged._tag);
      }
    }).pipe(Effect.scoped),
  depth,
);

const cuts = Arbitrary.array(
  Arbitrary.all({
    how: pick(["none", "lose", "before", "after"]),
    at: between(0, 9),
  }),
  { minLength: 9, maxLength: 9 },
);

// Plants: write each row as it is read; write without a look at what is there; move the position on before the last write.
it.effect.prop(
  "K3: whatever call the process dies at or loses the reply of, the next turn has every check right, writes none twice and never shows an older verdict",
  { pieces: histories, cuts },
  ({ pieces, cuts }) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      let queue = yield* w.start();
      w.take();
      for (const [index, piece] of pieces.entries()) {
        for (const row of piece) w.tell(row);
        const wanted = w.expected();
        const { how, at } = cuts[index]!;
        w.meet(how === "none" ? {} : how === "lose" ? { lose: at } : { kill: { at, when: how } });
        const ended = yield* queue.step;
        w.meet({});
        if (ended === "dies") {
          yield* queue.stop;
          queue = yield* w.start();
        } else yield* queue.step;
        expect(yield* w.all).toEqual(wanted);
        for (const write of w.take().landed) {
          // A write that changes nothing is a second one of the same result.
          expect(write).toHaveLength(1);
          for (const { commit, name, state } of write) expect(state).toBe(wanted[commit]![name]);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "K3 scenario: a red check is written before a green one, so no cut leaves all of them green",
  () =>
    Effect.gen(function* () {
      for (const [first, second] of [
        ["lint red", "tests red"],
        ["tests red", "lint red"],
      ] as const) {
        const w = yield* world;
        w.serves(commands);
        for (const row of [at(0, "running"), at(0, first)]) w.tell(row);
        const queue = yield* w.start();
        w.take();
        for (const row of [at(1, "running"), at(1, second)]) w.tell(row);
        yield* queue.step;
        expect(
          w
            .take()
            .landed.flat()
            .map(({ state }) => state),
        ).toEqual(["Failed", "Passed"]);
      }
    }).pipe(Effect.scoped),
);

const steps = Arbitrary.array(
  Arbitrary.all({
    event: pick(["start", "passed", "lint red", "tests red", "canceled", "nothing", "passed"]),
    down: pick(["no", "history", "checks", "post", "no", "no"]),
  }),
  { minLength: 1, maxLength: 8 },
);

// Plants: go on to the merge after a failed copy; keep a canceled commit out for good; fall back to the older pass.
it.effect.prop(
  "K5: a queued change merges once, at the first turn that copied everything and found every check passed, and never before",
  { steps },
  ({ steps }) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      const queue = yield* w.start();
      for (const row of [at(0, "running"), at(0, "passed")]) w.tell(row);
      yield* queue.step;
      yield* w.enqueue(0);
      let newest = 0;
      let state: Told["state"] = "passed";
      let copied: object = passed;
      let owed = false;
      let merged = false;
      const words = { running: pending, canceled: none, passed } as const;
      const last = [
        { event: "start", down: "no" },
        { event: "passed", down: "no" },
        { event: "nothing", down: "no" },
      ] as const;
      for (const { event, down } of [...steps, ...last]) {
        if (event === "start" || (event !== "nothing" && state !== "running")) {
          w.tell(at(++newest, "running"));
          owed = true;
          state = "running";
        }
        if (event !== "start" && event !== "nothing") {
          w.tell(at(newest, event));
          owed = true;
          state = event;
        }
        const wanted =
          state === "lint red"
            ? { ...passed, lint: "Failed" }
            : state === "tests red"
              ? { ...passed, tests: "Failed" }
              : words[state as keyof typeof words];
        const differs = JSON.stringify(wanted) !== JSON.stringify(copied);
        const fails =
          down === "history" || (down === "checks" && owed) || (down === "post" && owed && differs);
        w.meet(down === "no" ? {} : { down });
        yield* queue.step;
        w.meet({});
        if (!fails) {
          copied = wanted;
          owed = false;
          merged ||= state === "passed";
        }
        expect((yield* w.head) !== w.base, event + ", down: " + down).toBe(merged);
      }
      const head = yield* w.head;
      expect(merged).toBe(true);
      expect((yield* w.git.readCommit(head)).parents, "one merge, on what was there").toEqual([
        w.base,
        w.commits[0],
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "K5 scenario: one row that cannot be read holds every merge back, and each new trouble is said once",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      const queue = yield* w.start();
      for (const row of [at(0, "running"), at(0, "passed")]) w.tell(row);
      yield* queue.step;
      yield* w.enqueue(0);
      w.take();
      for (const down of ["merge", "merge", "history", "history", "merge"] as const) {
        w.meet({ down });
        yield* queue.step;
      }
      expect(w.take().logs).toHaveLength(3);
      w.meet({});
      yield* queue.stop;
      w.damage();
      const next = yield* w.start();
      for (let turn = 0; turn < 3; turn++) expect(yield* next.step).toBe("waits");
      expect(w.take()).toMatchObject({ calls: expect.not.arrayContaining(["merge"]) });
      expect(yield* w.head).toBe(w.base);
    }).pipe(Effect.scoped),
);

// Plants: merge on what the turn read first; read once more and copy it, but do not look again after that.
it.effect.prop(
  "K5: a build that turns red after any call of a turn holds the merge back, unless the merge itself is the next call",
  {
    after: between(0, 9),
    other: between(0, 9),
    again: pick(["lint red", "canceled", "running"]),
    fresh: Schema.Boolean,
  },
  ({ after, other, again, fresh }) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      let queue = yield* w.start();
      for (const row of [at(0, "running"), at(0, "passed")]) w.tell(row);
      yield* queue.step;
      yield* w.enqueue(0);
      if (fresh) yield* queue.stop;
      // Something new to copy, so that the turn has calls between its first read and the merge.
      for (const row of [at(1, "running", 1), at(1, "passed", 1)]) w.tell(row);
      w.take();
      let told = -1;
      const alongside = (nth: number) => {
        // A build of another commit keeps the turn copying.
        if (nth === other) w.tell(at(3, "running", 2));
        if (nth !== after) return;
        told = after;
        w.tell(at(2, "running"));
        if (again !== "running") w.tell(at(2, again));
      };
      w.meet({ alongside });
      if (fresh) queue = yield* w.start();
      else yield* queue.step;
      const merge = w.take().calls.indexOf("merge");
      expect(merge).toBeGreaterThan(-1);
      const merged = (yield* w.head) !== w.base;
      expect(merged).toBe(told === -1 || told >= merge - 1);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) } },
);

// Plant: let a failed call at the start end the process.
it.effect.each(["commands", "rule", "set rule"] as const)(
  "K3: a start whose %s call fails is said once and tried again until it works, and a lost reply is too",
  (down) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      w.meet({ down });
      const queue = yield* w.start();
      expect(queue.first).toBe("waits");
      expect(yield* queue.step).toBe("waits");
      const { calls, logs } = w.take();
      expect(calls).not.toContain("merge");
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatch(/^The queue hit an error and will try again: \w+\.$/u);
      w.meet({ lose: ["commands", "rule", "set rule"].indexOf(down) });
      yield* queue.step;
      yield* queue.step;
      expect(yield* w.rules.read(repository, main)).toEqual(Option.some(rule));
      expect(w.take().calls).toContain("merge");
    }).pipe(Effect.scoped),
);

// Plant: keep the last trouble after a step that worked.
it.effect("K5 scenario: a trouble that comes back after a good turn is said again", () =>
  Effect.gen(function* () {
    const w = yield* world;
    w.serves(commands);
    const queue = yield* w.start();
    w.take();
    for (const down of ["history", "history", undefined, "history"] as const) {
      w.meet(down ? { down } : {});
      yield* queue.step;
    }
    expect(w.take().logs).toHaveLength(2);
  }).pipe(Effect.scoped),
);

// Plant: say that nothing merged.
it.effect(
  "K5 scenario: a merge whose reply is lost is made once, and the line names the error alone",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      const queue = yield* w.start();
      for (const row of [at(0, "running"), at(0, "passed")]) w.tell(row);
      yield* queue.step;
      yield* w.enqueue(0);
      w.take();
      // The first call reads the history and finds nothing new, so the second is the merge.
      w.meet({ lose: 1 });
      yield* queue.step;
      const { calls, logs } = w.take();
      expect(calls).toEqual(["history", "merge"]);
      expect(logs).toEqual(["The queue hit an error and will try again: WriteMayHaveApplied."]);
      const head = yield* w.head;
      expect((yield* w.git.readCommit(head)).parents).toEqual([w.base, w.commits[0]]);
      for (let turn = 0; turn < 3; turn++) yield* queue.step;
      expect(yield* w.head).toBe(head);
      expect(w.take().logs).toEqual([]);
    }).pipe(Effect.scoped),
);

it.effect("K5 scenario: several waiting changes merge in one go, without a wait between them", () =>
  Effect.gen(function* () {
    const w = yield* world;
    w.serves(commands);
    // The two hold the same files, so they do not conflict.
    for (const commit of [0, 1])
      for (const state of ["running", "passed"] as const) w.tell(at(commit, state, commit));
    const queue = yield* w.start();
    for (const commit of [0, 1]) yield* w.enqueue(commit);
    yield* queue.step;
    const second = yield* w.git.readCommit(yield* w.head);
    expect(second.parents[1]).toBe(w.commits[1]);
    expect((yield* w.git.readCommit(second.parents[0]!)).parents).toEqual([w.base, w.commits[0]]);
  }).pipe(Effect.scoped),
);

const strict: RefRule.RefRule = {
  checks: rule.checks,
  needs: [{ paths: ["**"], approvals: 1, from: "any", person: true }],
};
const other = Ref.BranchName.make("release/1");

// Plants: take a turn first; write an equal rule; leave out the second branch.
it.effect.prop(
  "K6: the file's rule of every target branch is in place before the first merge, and an equal one is not written",
  { before: pick([undefined, rule, strict]), wants: pick([rule, strict]) },
  ({ before, wants }) =>
    Effect.gen(function* () {
      const w = yield* world;
      w.serves(commands);
      if (before) yield* w.rules.set(repository, main, before);
      yield* w.start({
        ...rows,
        rules: new Map([
          [main, wants],
          [other, wants],
        ]),
      });
      for (const target of [main, other])
        expect(yield* w.rules.read(repository, target)).toEqual(Option.some(wants));
      const { calls } = w.take();
      expect(calls.filter((call) => call === "set rule")).toHaveLength(before === wants ? 1 : 2);
      expect(calls.indexOf("merge")).toBeGreaterThan(calls.lastIndexOf("set rule"));
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 12 } },
);

type Runs = readonly (readonly [string, readonly string[]])[];
// Plants: skip the comparison; wait for good; take turns before the build host said what it runs.
it.effect.prop(
  "F2: a build host that runs something else than the file stops the queue process, which names what differs, and one that never ran is waited for",
  {
    runs: pick<Runs>([
      [[lint, ["pnpm", "lint"]]],
      [...commands, ["extra", ["x"]]],
      [
        [lint, ["pnpm", "lint", "--fix"]],
        [tests, ["pnpm", "test"]],
      ],
      [
        [lint, ["pnpm lint"]],
        [tests, ["pnpm", "test"]],
      ],
    ]),
    waits: Schema.Boolean,
  },
  ({ runs, waits }) =>
    Effect.gen(function* () {
      const w = yield* world;
      let stopped;
      if (waits) {
        for (const row of [at(0, "running"), at(0, "passed")]) w.tell(row);
        const queue = yield* w.start();
        yield* queue.step;
        expect(queue.first).toBe("waits");
        expect(yield* w.all).toEqual([{}, {}, {}]);
        const { calls, logs } = w.take();
        expect(calls).not.toContain("merge");
        expect(logs).toHaveLength(1);
        w.serves(new Map(runs));
        stopped = yield* queue.step;
      } else {
        w.serves(new Map(runs));
        stopped = (yield* w.start()).first;
      }
      if (typeof stopped === "string") return expect(stopped).toBe("an end");
      const error = Option.getOrThrow(Exit.findErrorOption(stopped.ended));
      expect(error._tag).toBe("HostsRefused");
      if (error._tag !== "HostsRefused") return;
      const now = new Map(runs);
      for (const name of new Set([...now.keys(), ...commands.keys()])) {
        const differs =
          JSON.stringify(now.get(name)) !== JSON.stringify(commands.get(Build.JobName.make(name)));
        expect(new RegExp(`\\b${name}\\b`, "u").test(error.message), name).toBe(differs);
      }
      expect(error.message).toMatch(/Restart the build host\.$/u);
      expect(yield* w.rules.read(repository, main)).toEqual(Option.none());
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 24 } },
);

// Plants: say it at the start; say it before the rules are there; say it at each turn; say it before the file is compared.
it.effect.prop(
  "R5: the queue process says that it is ready once: after the build host has run what the file says and the rules are in place, and before it copies or merges",
  {
    ran: Schema.Boolean,
    same: pick([true, true, false]),
    down: pick([undefined, "commands", "rule", "set rule"]),
  },
  ({ ran, same, down }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const runs = same ? commands : new Map([[lint, ["pnpm", "lint", "--old"]]]);
      if (ran) w.serves(runs);
      if (down) w.meet({ down });
      const queue = yield* w.start();
      const early = w.take();
      expect(early.readies).toHaveLength(ran && same && !down ? 1 : 0);
      if (typeof queue.first !== "string") return expect(same).toBe(false);
      w.meet({});
      w.serves(runs);
      yield* queue.step;
      if (same) yield* queue.step;
      const late = w.take();
      expect([...early.readies, ...late.readies]).toHaveLength(same ? 1 : 0);
      if (!same) return;
      const { calls, readies } = early.readies.length ? early : late;
      expect(readies[0]).toBeGreaterThan(calls.lastIndexOf("set rule"));
      expect(readies[0]).toBeLessThanOrEqual(calls.indexOf("history"));
      expect(yield* w.rules.read(repository, main)).toEqual(Option.some(rule));
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) } },
);

it.effect("a build of a commit the repository lacks is named and holds nothing back", () =>
  Effect.gen(function* () {
    const w = yield* world;
    w.serves(commands);
    const gone = w.commits[2];
    Object.assign(w.commits, { 2: "f".repeat(40) });
    for (const row of [at(0, "passed", 2), at(1, "passed", 0)]) w.tell(row);
    Object.assign(w.commits, { 2: gone });
    const queue = yield* w.start();
    expect(queue.first).toBe("waits");
    const { calls, logs } = w.take();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("f".repeat(40));
    expect(calls).toContain("merge");
    expect(yield* w.all).toEqual([passed, {}, {}]);
  }).pipe(Effect.scoped),
);

const before = {
  commands: new Map([[lint, ["pnpm", "lint", "--old"] as const]]),
  required: [lint],
  rules: new Map([[main, { checks: [], needs: strict.needs }]]),
  accounts: rows.accounts,
  budget: 0,
} as const;
const when = ["never", "old file", "new file"] as const;

// Plants: name the queue process alone while the build host never ran; make the build host's check wait for the queue's.
it.effect.each(when.flatMap((builds) => when.map((queue) => ({ builds, queue }))))(
  "a person who follows each line gets everything running on the new file: build host started on $builds, queue process on $queue",
  (began) =>
    Effect.gen(function* () {
      const w = yield* world;
      if (began.builds !== "never")
        w.serves(began.builds === "old file" ? before.commands : commands);
      let queue: Effect.Success<ReturnType<typeof w.start>> | undefined;
      if (began.queue !== "never")
        queue = yield* w.start(began.queue === "old file" ? before : rows);
      const lineOf = <A>(exit: Exit.Exit<A, { readonly message: string }>) =>
        Option.getOrUndefined(Exit.findErrorOption(exit))?.message;
      /** Does what a line says, in its order. A queue process that stops again has a line of its own. */
      const follow = (line: string): Effect.Effect<void, unknown, Scope.Scope> =>
        Effect.gen(function* () {
          for (const [, what] of line.matchAll(/start the (build host|queue process)/giu)) {
            if (what === "build host") w.serves(commands);
            else {
              yield* queue?.stop ?? Effect.void;
              queue = yield* w.start();
              const { first } = queue;
              const said = typeof first === "string" ? undefined : lineOf(first.ended);
              if (said) {
                yield* follow(said);
                queue = yield* w.start();
              }
            }
          }
        });
      const start = Effect.map(Effect.exit(checkHosts(rows, w.hosts)), lineOf);
      let line = yield* start;
      for (let left = 3; line !== undefined && left > 0; left--) {
        yield* follow(line);
        line = yield* start;
      }
      expect(line).toBeUndefined();
      // Whatever still waits for its turn takes it now.
      if (queue && began.builds === "never") yield* queue.step;
      expect(yield* w.rules.read(repository, main)).toEqual(Option.some(rule));
    }).pipe(Effect.scoped),
);

const KINDS = ["commands", "checks", "reviews"] as const;
const PROCESSES = ["build host", "queue process", "project"] as const;
/** Every order of the three processes. */
const orders = PROCESSES.flatMap((first) =>
  PROCESSES.filter((each) => each !== first).map(
    (second) =>
      [first, second, PROCESSES.find((each) => each !== first && each !== second)!] as const,
  ),
);
/** Another file: what of it changed. */
const changedIn = (kinds: ReadonlyArray<(typeof KINDS)[number]>) => {
  const runs = new Map<Build.JobName, readonly [string, ...string[]]>(commands);
  if (kinds.includes("commands")) runs.set(lint, ["pnpm", "lint", "--new"]);
  const required = kinds.includes("checks") ? ([lint] as const) : rows.required;
  const needs = kinds.includes("reviews") ? strict.needs : rule.needs;
  const wants = { checks: [...required].map((name) => Check.CheckName.make(name)), needs };
  return { ...rows, commands: runs, required, rules: new Map([[main, wants]]) };
};
const changes = Array.from({ length: 2 ** KINDS.length }, (_each, bits) =>
  KINDS.filter((_kind, at) => (bits >> at) % 2 === 1),
);

// Plants: leave the needs out of what the project compares; let the queue process go on with a build host that runs an older file; name the
// queue process alone while the build host never ran.
it.effect.each(
  orders.flatMap((order) => [true, false].map((before) => ({ order, before, said: order.join() }))),
)(
  "R5: started in the order $said, after a run on the file before: $before, each process that is too early names the one to start first",
  ({ order, before: ran }) =>
    Effect.forEach(changes, (kinds) =>
      Effect.gen(function* () {
        const w = yield* world;
        if (ran) {
          w.serves(commands);
          yield* (yield* w.start()).stop;
        }
        const file = changedIn(kinds);
        const what = `${ran} ${kinds.join(" and ")}`;
        let builds = false;
        /** Whether the queue process put the new file's rules in place. */
        let works = false;
        let queue: Effect.Success<ReturnType<typeof w.start>> | undefined;
        for (const process of order) {
          if (process === "build host") {
            w.serves(file.commands);
            builds = true;
            // One that waited for its first run goes on by itself.
            if (queue?.first === "waits" && !works) {
              yield* queue.step;
              works = true;
            }
            continue;
          }
          const older = ran && !builds && kinds.includes("commands");
          if (process === "queue process") {
            queue = yield* w.start(file);
            const { first } = queue;
            if (typeof first !== "string") {
              expect(older, what).toBe(true);
              const { message } = Option.getOrThrow(Exit.findErrorOption(first.ended));
              expect(message, what).toMatch(/: lint differs\. Restart the build host\.$/u);
            } else expect(older, what).toBe(false);
            works = !older && (ran || builds);
            continue;
          }
          const exit = yield* Effect.exit(checkHosts(file, w.hosts));
          const said = Option.getOrUndefined(Exit.findErrorOption(exit))?.message;
          const parts = kinds.filter((kind) => kind !== "commands");
          if (older) expect(said, what).toMatch(/: lint differs\. Restart the build host\.$/u);
          else if (works || (ran && parts.length === 0)) expect(said, what).toBeUndefined();
          else if (ran)
            expect(said, what).toMatch(
              new RegExp(`its ${parts.join(" and ")} differ\\. Restart the queue process\\.$`, "u"),
            );
          else
            expect(said, what).toMatch(
              builds
                ? /no merge rule for main yet\. Start the queue process\.$/u
                : /no merge rule for main yet\. Start the build host, then start the queue process\.$/u,
            );
        }
      }).pipe(Effect.scoped),
    ),
);
