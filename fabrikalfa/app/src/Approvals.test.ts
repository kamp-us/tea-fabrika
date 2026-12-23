// The laws of `approve` over a real local code host: A3 (its app half), A4, A5, A6 and the app half of A1 of ticket 4193. Who typed a line is
// said by a stand-in here. `TypedLine.test.ts` of `@kalfa/os` holds how a project knows, and `Approvals.integration.test.ts` has a real room.
import { expect, it } from "@effect/vitest";
import { ChangeRequest, Check, CodeHost, Errors, Settings } from "@kalfa/codehost";
import type { approve as contract } from "@kalfa/fabrika/approve";
import { CommitId } from "@kalfa/git/CommitId";
import { HumanId } from "@kalfa/identity";
import { SendFailed } from "@kalfa/os";
import { Process, Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Duration, Effect, Fiber, Option, Schema, type Scope } from "effect";
import { Digest } from "effect/crypto";
import { TestClock } from "effect/testing";

import { accounts, hostScene, main, people, repository } from "./Approvals.test-support.ts";
import { approvals } from "./Approvals.ts";
import { type ReviewHost, reviewHost } from "./LocalHosts.ts";

type Answer = typeof contract.answer.Type;
type Args = (typeof contract.input.Type)["args"];
const refused = (why: string) => ({ _tag: "refused", why });
const one = <const Values extends readonly [string, ...string[]]>(...values: Values) =>
  Arbitrary.schema(Schema.Literals(values));
const upTo = (least: number, most: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most })));

/** What a project says about a line: whose it is, that nobody typed it, that ada typed it and has lost the room since, or why it cannot say. */
const LINES = ["ada", "ben", "cem", "nobody", "denied", "invalid", "unavailable"] as const;
type Line = (typeof LINES)[number];
const program = { name: "/packs/fabrika/approve", version: "c".repeat(64) };
/** One line's job, asked as its runner asks, over a project that says `line` of it. The job is named after nothing a caller sends. */
const asking = (reviews: ReviewHost, line: () => Line, jobOf = (id: string) => id) => {
  const bound: unknown[] = [];
  const failure = (reason: "denied" | "invalid" | "unavailable") => new SendFailed({ reason });
  /** A job whose saved request does not hold up gets neither answer. */
  const judged = <A>(
    use: (line: Exclude<Line, "invalid" | "unavailable">) => Effect.Effect<A, SendFailed>,
  ) =>
    Effect.suspend(() => {
      const said = line();
      return said === "invalid" || said === "unavailable" ? Effect.fail(failure(said)) : use(said);
    });
  const host = {
    bind: (...request: readonly unknown[]) => {
      bound.push(request);
      return judged((said) =>
        said === "denied" ? Effect.fail(failure(said)) : Effect.succeed({}),
      );
    },
    typedBy: (request: readonly unknown[]) =>
      judged((said) =>
        Effect.succeed(
          said === "nobody"
            ? ("not typed" as const)
            : {
                job: Process.Id.make(jobOf(String(request[2]))),
                // It says who typed the line and nothing of what they may do now, so one who lost the room is named too.
                person: HumanId.make(said === "denied" ? "ada" : said),
              },
        ),
      ),
  } as unknown as Parameters<ReturnType<typeof approvals>>[0];
  const { call } = approvals(program, { people, reviews })(host);
  const ask = (id: string, args: Args) =>
    call({ args, id: Program.DeliveryId.make(id) }) as Effect.Effect<Answer>;
  return { ask, bound };
};

/** Runs a law with no second try, so a fault in the code under test shows at once and not after a minute. */
const asOnce = <A, E>(law: Effect.Effect<A, E, Scope.Scope | Digest.Digest>) =>
  law.pipe(
    Effect.scoped,
    Effect.provideService(Program.AskWait, Duration.zero),
    Effect.provide(Digest.layerWebCrypto),
  );

const CI = [".github/check.yaml", ".kalfa/kalfa.toml", "ops/deploy.sh"] as const;
const PATHS = ["docs/a.md", "src/b.ts", "docs/kalfa.toml", ...CI] as const;
const patterns = [".github/**", ".kalfa/kalfa.toml", "ops/**"] as const;
const STATES = ["Passed", "Failed", "Pending", "None", "absent"] as const;
const STEPS = [
  "push",
  "same commit in a second change",
  "someone else merges",
  "merge",
  "look",
  "look",
  "yes",
  "yes",
  "yes",
  "yes at an older patch set",
  "yes with too few characters",
  "yes to an unknown commit",
  "again",
  "again",
  "take back",
] as const;
const step = Arbitrary.all({
  kind: Arbitrary.schema(Schema.Literals(STEPS)),
  line: Arbitrary.schema(Schema.Literals(["ada", "ada", "ben", "ben", ...LINES.slice(2, 6)])),
  change: upTo(0, 1),
  which: upTo(0, 99),
  length: Arbitrary.schema(Schema.Literals([7, 12, 39, 40])),
  path: Arbitrary.schema(Schema.Literals(PATHS)),
  checks: Arbitrary.all([
    Arbitrary.schema(Schema.Literals(STATES)),
    Arbitrary.schema(Schema.Literals(STATES)),
  ]),
});
/** What the law must reach. Each is counted by the model as a step begins, never by an answer. */
const CASES = [
  ...["look", "yes"].flatMap((kind) =>
    ["ada", "ben", "cem", "nobody", "denied", "invalid"].map((line) => `${kind} by ${line}`),
  ),
  "a yes the host adds",
  "a second yes that says the same",
  "a yes after another account's",
  "a yes after a push",
  "a yes after it was taken back",
  "again, and nothing changed",
  "again after a push",
  "again after it was taken back",
  "again after the merge",
  "again without access",
  "two open changes",
  "an ended change",
  "an older patch set",
  "too few characters",
  "an unknown commit",
  "a look after the target moved",
];
const seen = new Map(CASES.map((name) => [name, 0]));

interface Change {
  readonly id: ChangeRequest.ChangeRequestId;
  readonly branch: string;
  sets: CommitId[];
  open: boolean;
  reviews: { by: number; commit: CommitId }[];
  touched: boolean;
}
interface Ask {
  readonly id: string;
  readonly args: Args;
  readonly line: Line;
  readonly added?: { readonly change: Change; readonly commit: CommitId; readonly name: string };
}

// Plants: count a look as a yes; take the first person listed; use the member's name for the account's; ask for the newest commit before a saved
// request; accept an older patch set, or fewer than 40 characters; ignore what `bind` refuses; name the request after the message and not the job.
it.live.prop(
  "A1, A3 to A6: only a listed person's own typed yes adds a review, one for each job, at the newest commit of one open change, and a look adds nothing",
  { steps: Arbitrary.array(step, { minLength: 25, maxLength: 40 }) },
  ({ steps }) =>
    Effect.gen(function* () {
      const s = yield* hostScene;
      let line: Line = "ada";
      const reviews = reviewHost({ repository, ci: patterns }, s.git, s);
      const { ask } = asking(
        reviews,
        () => line,
        (id) => id.replace("message-", ""),
      );
      const count = (name: string) => {
        expect(CASES, "a planned case").toContain(name);
        seen.set(name, seen.get(name)! + 1);
      };
      const changes: Change[] = [];
      const asked: Ask[] = [];
      /** Each commit a law made: what it stands on, its one file and its checks. */
      const made = new Map<
        CommitId,
        { parent: CommitId; path: string; checks: readonly (typeof STATES)[number][] }
      >();
      const landed = new Set<CommitId>([s.root]);
      let serial = 0;
      let moved = false;
      const push = Effect.fnUntraced(function* (
        n: number,
        { path, checks }: (typeof steps)[number],
      ) {
        const held = changes[n];
        if (held && !held.open) return;
        const branch = "work/" + n;
        const parent = held?.sets.at(-1) ?? s.root;
        // Every commit has a file of its own beside the drawn one, so no two are the same.
        const commit = yield* s.commit(parent, [`own/${++serial}`, path]);
        made.set(commit, { parent, path, checks });
        for (const [i, state] of checks.entries())
          if (state !== "absent") yield* s.checked(commit, "job" + i, state as Check.CheckState);
        yield* s.point(branch, commit);
        if (held) held.sets.push(commit);
        else
          changes[n] = {
            id: yield* s.open(branch),
            branch,
            sets: [commit],
            open: true,
            reviews: [],
            touched: false,
          };
        yield* settle;
      });
      /** What the host holds, against the law's own list. This also lets the host see a push before a look is judged. */
      const settle = Effect.suspend(() =>
        Effect.forEach(changes.filter(Boolean), (change) =>
          Effect.gen(function* () {
            const sets = Option.getOrThrow(yield* s.patchSets.read(change.id));
            expect(sets.map(({ commit }) => commit)).toEqual(change.sets);
            expect(yield* s.reviewsOf(change.id)).toEqual(
              change.reviews.map((each) => ({ says: "Approve", ...each })),
            );
          }),
        ),
      );
      const placed = (change: Change, commit: CommitId) => ({
        commit,
        change: change.id.number,
        patchSet: change.sets.lastIndexOf(commit) + 1,
      });
      /** The files the change has over `main`, by the law's own record of who made which commit. */
      const patchOf = (commit: CommitId) => {
        const paths = new Set<string>();
        let at = commit;
        while (!landed.has(at)) {
          const { parent, path } = made.get(at)!;
          paths.add(path);
          paths.add("own of " + at);
          at = parent;
        }
        const ci = [...paths].filter((path) => CI.some((each) => each === path)).length;
        return { base: at, changed: paths.size, ci };
      };
      const checksOf = (commit: CommitId) => {
        const states = made.get(commit)!.checks;
        const [passed, failed, waiting, none] = STATES.map(
          (state) => states.filter((each) => each === state).length,
        );
        return { passed, failed, waiting, none };
      };
      const expected = (args: Args, who: Line): { answer: unknown; add?: Ask["added"] } => {
        if (who === "denied") return { answer: refused("denied") };
        if (who === "invalid") return { answer: refused("invalid") };
        if (who === "nobody") return { answer: refused("untyped") };
        if (who !== "ada" && who !== "ben") return { answer: refused("account") };
        if (args.yes && args.commit.length < 40) return { answer: refused("short") };
        const ends = changes.filter(
          (each) => each?.open && each.sets.at(-1)!.startsWith(args.commit),
        );
        if (ends.length === 0) return { answer: refused("none") };
        if (ends.length > 1) return { answer: refused("many") };
        const change = ends[0]!;
        const commit = change.sets.at(-1)!;
        const at = placed(change, commit);
        return args.yes
          ? {
              answer: { _tag: "approved", ...at, account: accounts[who].name },
              add: { change, commit, name: accounts[who].name },
            }
          : {
              answer: {
                _tag: "looked",
                ...at,
                target: main,
                patch: patchOf(commit),
                checks: checksOf(commit),
              },
            };
      };
      const send = Effect.fnUntraced(function* (args: Args) {
        const id = crypto.randomUUID();
        const { answer, add } = expected(args, line);
        const before = yield* s.kept;
        expect(yield* ask("message-" + id, args)).toEqual(answer);
        if (add) {
          const by = accounts[line as "ada" | "ben"].id;
          const mine = add.change.reviews.filter((each) => each.by === by).at(-1);
          count(
            mine?.commit === add.commit ? "a second yes that says the same" : "a yes the host adds",
          );
          if (add.change.reviews.some((each) => each.by !== by))
            count("a yes after another account's");
          if (add.change.sets.length > 1) count("a yes after a push");
          if (add.change.touched) count("a yes after it was taken back");
          if (mine?.commit !== add.commit) add.change.reviews.push({ by, commit: add.commit });
          // The review leads back to its line, and a retry is known by the job alone.
          expect(Option.isSome(yield* s.reviews.saved(id)), "saved under its job").toBe(true);
        } else expect(yield* s.kept, "nothing is written").toBe(before);
        asked.push({ id, args, line, ...(add ? { added: add } : {}) });
        yield* settle;
      });
      for (const n of [0, 1]) yield* push(n, steps[n]!);
      for (const each of steps) {
        const change = changes[each.change]!;
        const newest = change.sets.at(-1)!;
        line = each.line as Line;
        switch (each.kind) {
          case "push":
            yield* push(each.change, each);
            break;
          case "same commit in a second change": {
            const other = changes[1 - each.change]!;
            if (!change.open || !other.open || newest === other.sets.at(-1)) break;
            yield* s.point(other.branch, newest);
            other.sets.push(newest);
            yield* settle;
            break;
          }
          case "someone else merges": {
            const head = (yield* s.headOf(main))!;
            yield* s.point(main, yield* s.commit(head, [`others/${++serial}`, "docs/other.md"]));
            moved = true;
            break;
          }
          case "merge": {
            // Else nothing would be left to ask about for most of the run.
            if (each.which % 3 > 0 || !change.open) break;
            yield* s.merge(change.id, newest);
            change.open = false;
            for (let at = newest; !landed.has(at); at = made.get(at)!.parent) landed.add(at);
            moved = true;
            break;
          }
          case "look": {
            count("look by " + each.line);
            if (moved) count("a look after the target moved");
            if (!change.open) count("an ended change");
            yield* send({ commit: newest.slice(0, each.length) });
            break;
          }
          case "yes": {
            count("yes by " + each.line);
            if (changes.every(({ open, sets }) => open && sets.at(-1) === newest))
              count("two open changes");
            yield* send({ commit: newest, yes: true });
            break;
          }
          case "yes at an older patch set": {
            const older = change.sets[each.which % change.sets.length]!;
            if (older === newest) break;
            count("an older patch set");
            yield* send({ commit: older, yes: true });
            break;
          }
          case "yes with too few characters":
            count("too few characters");
            yield* send({ commit: newest.slice(0, Math.min(each.length, 39)), yes: true });
            break;
          case "yes to an unknown commit":
            count("an unknown commit");
            yield* send({ commit: "0".repeat(40), yes: true });
            break;
          case "again": {
            const last = asked.filter(({ added }) => added);
            const again = last[each.which % last.length];
            if (!again?.added) break;
            const { added } = again;
            // The project checks the person again, so one who lost the room since is told so.
            const isOut = each.which % 5 === 0;
            line = isOut ? "denied" : again.line;
            const before = yield* s.kept;
            const stands = added.change.reviews.some((one) => one.commit === added.commit);
            count(
              isOut
                ? "again without access"
                : !added.change.open
                  ? "again after the merge"
                  : added.change.sets.at(-1) !== added.commit
                    ? "again after a push"
                    : stands
                      ? "again, and nothing changed"
                      : "again after it was taken back",
            );
            expect(yield* ask("message-" + again.id, again.args)).toEqual(
              isOut
                ? refused("denied")
                : { _tag: "approved", ...placed(added.change, added.commit), account: added.name },
            );
            expect(yield* s.kept, "nothing is written").toBe(before);
            break;
          }
          case "take back": {
            const [first] = change.reviews;
            if (!change.open || !first) break;
            yield* s.reviews.dismiss(
              change.id,
              Object.values(accounts).find(({ id }) => id === first.by)!.id,
            );
            change.reviews = change.reviews.filter(({ by }) => by !== first.by);
            change.touched = true;
            break;
          }
        }
        yield* settle;
      }
    }).pipe(asOnce),
  { arbitrary: { seed: 4193, runs: runsFor({ fast: 25, full: 150 }) }, timeout: 180_000 },
);
it("the law above met every case it is about", () => {
  expect([...seen].filter(([, times]) => times === 0).map(([name]) => name)).toEqual([]);
});

/** Commits that share their first characters, which no Git here can be made to hold. */
const base = "3f9a2c1";
const POOL = [
  base.padEnd(40, "0"),
  base.padEnd(39, "0") + "1",
  base.padEnd(40, "4"),
  "9c1b2aa".padEnd(40, "0"),
].map((text) => CommitId.make(text));
const listed = Arbitrary.all({
  open: one("Open", "Open", "Open", "Draft", "Merged", "Closed"),
  sets: Arbitrary.array(upTo(0, POOL.length - 1), { minLength: 1, maxLength: 3 }),
});
// Plants: match any patch set; take the first of several; call two changes at one commit two commits.
it.live.prop(
  "A4: a few characters mean one commit, or the person is told why not",
  {
    changes: Arbitrary.array(listed, { maxLength: 4 }),
    which: upTo(0, POOL.length - 1),
    length: Arbitrary.schema(Schema.Literals([7, 38, 39, 40])),
  },
  ({ changes, which, length }) =>
    Effect.gen(function* () {
      const s = yield* hostScene;
      const held = changes.map(({ open, sets }, i) => ({
        _tag: open,
        id: new ChangeRequest.ChangeRequestId({
          repository,
          number: ChangeRequest.ChangeRequestId.fields.number.make(i + 1),
        }),
        target: main,
        newest: POOL[sets.at(-1)!]!,
        sets: sets.map((at) => ({ commit: POOL[at]! })),
      }));
      // Only the listing is a stand-in. Git holds none of these commits, so the files of a change are not known.
      const reads = {
        changeRequests: (_: unknown, filter: ChangeRequest.Filter) =>
          Effect.succeed(held.filter((each) => filter.matches(each as never))),
        checks: () => Effect.succeed([]),
      };
      const reviews = reviewHost({ repository, ci: patterns }, s.git, {
        host: CodeHost.make(
          reads as never,
          { most: Settings.Most.make(100) },
          CodeHost.Watching.Polled(Duration.seconds(1)),
        ),
        patchSets: {
          read: (id: ChangeRequest.ChangeRequestId) =>
            Effect.succeed(
              Option.fromUndefinedOr(
                held[id.number - 1]?.sets.map((set, i) => ({ ...set, number: i + 1 })),
              ),
            ),
        },
        reviews: s.reviews,
      } as never);
      const { ask } = asking(reviews, () => "ada");
      const typed = POOL[which]!.slice(0, length);
      const ends = held.filter(({ _tag, newest }) => _tag === "Open" && newest.startsWith(typed));
      const commits = new Set(ends.map(({ newest }) => newest));
      const said = yield* ask(crypto.randomUUID(), { commit: typed });
      if (ends.length === 0) expect(said).toEqual(refused("none"));
      else if (commits.size > 1) expect(said).toEqual(refused("unclear"));
      else if (ends.length > 1) expect(said).toEqual(refused("many"));
      else
        expect(said).toEqual({
          _tag: "looked",
          commit: ends[0]!.newest,
          change: ends[0]!.id.number,
          patchSet: ends[0]!.sets.length,
          target: main,
          patch: null,
          checks: { passed: 0, failed: 0, waiting: 0, none: 0 },
        });
    }).pipe(asOnce),
  { arbitrary: { runs: runsFor({ fast: 60, full: 400 }) }, timeout: 120_000 },
);

// Plant: answer `approved` when no open change ends at the commit.
it.live(
  "A4: on a host that was never written to, a look and a yes find no change and leave no row",
  () =>
    Effect.gen(function* () {
      const s = yield* hostScene;
      const before = yield* s.kept;
      const { ask } = asking(reviewHost({ repository, ci: patterns }, s.git, s), () => "ada");
      for (const commit of [s.root, s.root.slice(0, 7)])
        expect(yield* ask(crypto.randomUUID(), { commit })).toEqual(refused("none"));
      const id = crypto.randomUUID();
      // The same line's job asks again as the same request, and is told the same.
      for (const _ of [1, 2])
        expect(yield* ask(id, { commit: s.root, yes: true })).toEqual(refused("none"));
      expect(yield* s.reviews.saved(id)).toEqual(Option.none());
      expect(yield* s.kept).toBe(before);
    }).pipe(asOnce),
);

const down = new Errors.HostUnavailable({});
const lost = new Errors.WriteMayHaveApplied({});
/** What goes wrong at one try: nothing, before the write, after it, or in the project that must say who asks. */
const FAULTS = ["none", "before", "after", "project"] as const;
// Plants: tell the person at the first fault; ask as a new request at each try; stop asking the project after the first try.
it.effect.prop(
  "A3: a host that is away is asked again as the same request, so a lost reply leaves one review, and after a minute the person is told to type again",
  {
    faults: Arbitrary.array(Arbitrary.schema(Schema.Literals(FAULTS)), { maxLength: 6 }),
    ends: Arbitrary.schema(Schema.Boolean),
  },
  ({ faults, ends }) =>
    Effect.gen(function* () {
      const s = yield* hostScene;
      const commit = yield* s.commit(s.root, ["docs/a.md"]);
      yield* s.point("work/0", commit);
      const change = yield* s.open("work/0");
      let tries = 0;
      const now = () => (tries <= faults.length ? faults[tries - 1] : ends ? "none" : "before");
      const reviews = reviewHost({ repository, ci: patterns }, s.git, {
        ...s,
        reviews: {
          ...s.reviews,
          add: (...review) =>
            Effect.suspend(() => {
              if (now() === "before") return Effect.fail(down);
              const added = s.reviews.add(...review);
              return now() === "after" ? Effect.andThen(added, lost) : added;
            }),
        },
      });
      const { ask, bound } = asking(reviews, () => {
        // The project is asked twice at each try: whether the request stands, then who typed it.
        const asked = bound.length;
        tries = asked;
        return now() === "project" ? "unavailable" : "ada";
      });
      const id = crypto.randomUUID();
      const fiber = yield* Effect.forkChild(ask(id, { commit, yes: true }));
      // A little at a time, with real time between, since the host's own work is real.
      yield* Effect.repeat(
        Effect.andThen(TestClock.adjust("100 millis"), TestClock.withLive(Effect.sleep(0))),
        { until: () => fiber.pollUnsafe() !== undefined, times: 1500 },
      );
      const said = yield* Fiber.join(fiber);
      const wrote = faults.includes("after") || faults.includes("none") || ends;
      const told = faults.some((fault) => fault === "none" || fault === "after") || ends;
      expect(said).toEqual(
        told
          ? { _tag: "approved", commit, change: change.number, patchSet: 1, account: "ada" }
          : refused("unavailable"),
      );
      expect(yield* s.reviewsOf(change)).toEqual(wrote ? [{ says: "Approve", by: 1, commit }] : []);
      expect(new Set(bound.map((each) => JSON.stringify(each)))).toEqual(
        new Set([JSON.stringify([program.name, program.version, id, { _tag: "@wake", data: {} }])]),
      );
      expect(bound.length).toBe(tries);
    }).pipe(Effect.scoped, Effect.provide(Digest.layerWebCrypto)),
  { arbitrary: { runs: runsFor({ fast: 25, full: 150 }) } },
);

it.live("A9: a fault nobody listed is told by no text of its own", () =>
  Effect.gen(function* () {
    const s = yield* hostScene;
    const commit = yield* s.commit(s.root, ["docs/a.md"]);
    yield* s.point("work/0", commit);
    yield* s.open("work/0");
    for (const fault of [
      new Errors.HostRefused({ reason: "denied" }),
      new Errors.HostUnreadable({}),
      "a defect",
    ]) {
      const failing = () =>
        typeof fault === "string" ? Effect.die(new Error("PRIVATE")) : Effect.fail(fault as never);
      const reviews = reviewHost({ repository, ci: patterns }, s.git, {
        ...s,
        reviews: { ...s.reviews, add: failing },
      });
      const { ask } = asking(reviews, () => "ada");
      const said = yield* ask(crypto.randomUUID(), { commit, yes: true }).pipe(
        Effect.provideService(Program.AskWait, Duration.zero),
      );
      // A crash says nothing about the request, so it counts as no answer.
      expect(said).toEqual(refused(typeof fault === "string" ? "unavailable" : "host"));
    }
  }).pipe(Effect.scoped, Effect.provide(Digest.layerWebCrypto)),
);
