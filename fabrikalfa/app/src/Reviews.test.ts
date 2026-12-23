// The laws of the host of `review` that need no real git: who may review, what is free, what is bought and how often, and what is published.
// The reviewer is a stand-in. The code host, the tickets and the rows are the product's own, over memory. Reviews.integration.test.ts has the
// rest.
import { NodeCrypto } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Build } from "@kalfa/ci";
import type { CommitId } from "@kalfa/git/CommitId";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  agents,
  asked,
  checkRow,
  inTime,
  settle,
  type World,
  world,
  worldOf,
} from "./Reviews.test-support.ts";

const local = <A, E>(law: Effect.Effect<A, E, Effect.Services<typeof world>>) =>
  law.pipe(Effect.scoped, Effect.provide(NodeCrypto.layer));
const depth = (fast: number, full: number) => ({
  arbitrary: { seed: 3842, runs: runsFor({ fast, full }) },
});
const stuck = (why: string) => ({ _tag: "stuck", why });
const approved = (commit: CommitId) => ({ _tag: "approved", commit });
const notes = ["Too cold.", "No cup."] as const;
const changes = (commit: CommitId) => ({ _tag: "changes", commit, notes });
const kindsOf = (w: World) => Effect.map(w.rows, (rows) => rows.map(({ _tag }) => _tag));
/** All that costs or shows anything. */
const spent = (w: World) =>
  Effect.map(kindsOf(w), (rows) => ({
    paid: w.paid.length,
    turns: w.turns.size,
    posted: w.posted.length,
    asked: rows.filter((tag) => tag === "asked").length,
  }));
/** Asks in a life of its own, and gives the answer when there is one after a while. */
const answered = Effect.fnUntraced(function* (
  w: World,
  id: string,
  commit: CommitId,
  options?: Parameters<typeof asked>[3],
) {
  yield* Effect.scoped(
    Effect.gen(function* () {
      const ask = yield* w.open();
      void (yield* ask(id, commit, options));
      yield* settle;
    }),
  );
  return w.answers.find((each) => each.id === id)?.answer;
});

// Plants: check the authors after the send; compare names; drop unpushed edits; reuse a verdict before the authors are read.
it.effect.prop(
  "V5 an agent that worked on this ticket's code never reviews it, whatever it is called, and nothing is paid, asked or published",
  {
    how: Schema.Literals([
      "not at all",
      "pushed",
      "pushed from another job",
      "for another ticket",
      "asked and never ended",
      "asked and stuck",
      "accepted and never pushed",
      "an outside commit with its files",
      "the same files as another builder",
    ]),
    last: Schema.Boolean,
    /** The push names a job that is not its own. */
    lies: Schema.Boolean,
    renamed: Schema.Boolean,
    /** It gave a verdict here before it was asked to build. */
    earlier: Schema.Boolean,
  },
  ({ how, last, lies, renamed, earlier }) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { scout, forge } = agents;
        const by = renamed ? "helper" : "scout";
        if (renamed) w.script.names.set("helper", { ...scout, name: by as typeof scout.name });
        const { id: owner } = w.asking.owner;
        const elsewhere = "00000000-0000-4000-8000-000000000777";
        let commit = yield* w.build();
        const isUnpushed = how.startsWith("asked") || how === "accepted and never pushed";
        const free = isUnpushed || how === "not at all";
        if (!free) {
          const made = yield* w.commit();
          const other = how === "pushed from another job";
          yield* w.edit(
            scout,
            how === "for another ticket" ? 99 : w.ticket,
            w.root,
            [made.tree],
            other ? elsewhere : owner,
          );
          if (how === "the same files as another builder")
            yield* w.edit(forge, w.ticket, w.root, [made.tree], owner);
          if (how !== "an outside commit with its files")
            yield* w.push(made, lies ? { job: elsewhere } : {});
          yield* w.builds.add(made.commit);
          commit = made.commit;
        }
        if (!last) commit = yield* w.build();
        if (earlier && free)
          expect(yield* asked(w, "earlier", commit, { by })).toEqual(approved(commit));
        const holds =
          how === "asked and never ended"
            ? "open"
            : how === "asked and stuck"
              ? "stuck"
              : [yield* w.treeOf(w.root)];
        if (isUnpushed) yield* w.edit(scout, w.ticket, w.root, holds, elsewhere);
        const before = yield* spent(w);
        const answer = yield* asked(w, "now", commit, { by });
        if (how === "not at all") {
          expect(answer).toEqual(approved(commit));
          expect((yield* spent(w)).paid).toBe(1);
          return;
        }
        expect(answer).toEqual(stuck("author"));
        expect(yield* spent(w)).toEqual(before);
      }),
    ),
  { ...depth(40, 400), timeout: 180_000 },
);

const fine = "fine" as const;
/** Each free check, in the order it is told, and how it can fail. */
const checks = {
  ticket: ["another job's step"],
  plan: ["no plan", "the ticket changed since"],
  change: ["closed", "merged", "a newer commit", "never on it"],
  build: ["never asked", "failed", "another job counts now", "runs"],
  agent: ["gone"],
  authors: ["a builder", "a push without an edit"],
  right: ["no row", "another repository", "another right"],
  size: ["too large"],
} as const;
type Broken = { readonly [K in keyof typeof checks]: typeof fine | (typeof checks)[K][number] };
/** The one word for each, by hand. Undefined: nobody can say yet, so there is no answer. */
const told: Readonly<Record<string, string | undefined>> = {
  "another job's step": "ticket",
  "no plan": "plan",
  "the ticket changed since": "plan",
  closed: "closed",
  merged: "closed",
  "a newer commit": "newer",
  "never on it": "closed",
  "never asked": "build",
  failed: "build",
  "another job counts now": "build",
  runs: undefined,
  gone: "agent",
  "a builder": "author",
  "a push without an edit": "unknown",
  "no row": "unpublished",
  "another repository": "unpublished",
  "another right": "unpublished",
  "too large": "large",
};
const choose = <const A extends readonly [string, ...string[]]>(ways: A) =>
  Schema.Literals([fine, fine, fine, fine, fine, ...ways] as [
    typeof fine,
    ...(A[number] | typeof fine)[],
  ]);
// Plants: check the right after the turn; take a build that runs for a passed one; answer `newer` for a closed change; leave the plan's own check out.
it.effect.prop(
  "V6 every free check comes before the turn: the first that fails is told, one that is not known yet is waited for, and neither pays",
  {
    broken: Schema.Struct({
      ticket: choose(checks.ticket),
      plan: choose(checks.plan),
      change: choose(checks.change),
      build: choose(checks.build),
      agent: choose(checks.agent),
      authors: choose(checks.authors),
      right: choose(checks.right),
      size: choose(checks.size),
    }),
  },
  ({ broken }: { readonly broken: Broken }) =>
    local(
      Effect.gen(function* () {
        const w = yield* worldOf(broken.plan !== "no plan");
        const { script } = w;
        yield* w.build();
        const made = yield* w.commit();
        if (broken.authors !== "a push without an edit")
          yield* w.edit(agents.forge, w.ticket, w.root, [made.tree]);
        yield* w.push(made);
        let { commit } = made;
        if (broken.change === "never on it") commit = yield* w.elsewhere;
        const { build } = broken;
        if (build !== "never asked")
          yield* w.builds.add(
            commit,
            build === "runs" ? "running" : build === "failed" ? "failed" : "passed",
          );
        if (build === "another job counts now")
          script.jobs = [...script.jobs, { name: Build.JobName.make("slow"), counts: true }];
        if (broken.plan === "the ticket changed since") yield* w.move("words");
        if (broken.change === "a newer commit") yield* w.build();
        if (broken.change === "closed") yield* w.close(w.change());
        if (broken.change === "merged") yield* w.mergeByHand(w.change(), w.root);
        if (broken.agent === "gone") script.names.clear();
        if (broken.authors === "a builder") yield* w.edit(agents.scout, w.ticket, w.root, "open");
        if (broken.right !== fine)
          script.relationships = {
            "no row": [],
            "another repository": [checkRow("checker", "checks:local/other")],
            "another right": [checkRow("queuer", "queue:local/try")],
          }[broken.right];
        script.large = broken.size !== fine;
        const other = yield* w.job();
        const step = broken.ticket === fine ? w.asking.deep.id : other.deep.id;

        const first = (Object.keys(checks) as (keyof Broken)[])
          .map((name) => broken[name])
          .find((way) => way !== fine);
        const answer = yield* answered(w, "r1", commit, { step });
        if (first === undefined) {
          expect(answer).toEqual(approved(commit));
          expect(w.paid).toEqual([commit]);
          return;
        }
        const why = told[first];
        expect(answer, first).toEqual(why === undefined ? undefined : stuck(why));
        expect(yield* spent(w), first).toMatchObject({ paid: 0, posted: 0, asked: 0 });
      }),
    ),
  { ...depth(60, 600), timeout: 180_000 },
);

it.effect(
  "V6 vector: a push without an answer is waited for, whichever commit of the change is asked about",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const commit = yield* w.build();
        const made = yield* w.commit();
        yield* w.edit(agents.forge, w.ticket, w.root, [made.tree]);
        yield* w.push(made, { answered: false });
        yield* w.builds.add(made.commit);
        expect(yield* answered(w, "r1", made.commit)).toBeUndefined();
        expect(yield* answered(w, "r2", commit)).toBeUndefined();
        expect(yield* spent(w)).toMatchObject({ paid: 0, asked: 0 });
      }),
    ),
);

it.effect(
  "V6 vector: a commit from outside is reviewed, and its check says how many there are",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        yield* w.build();
        yield* w.commit();
        const { commit } = yield* w.commit();
        yield* w.builds.add(commit);
        expect(yield* asked(w, "r1", commit)).toEqual(approved(commit));
        expect((yield* w.checkOf(commit))?.summary).toContain(
          "\n2 commits were pushed from outside. Their authors are not known here.",
        );
      }),
    ),
);

/** What happens between two requests for one commit, and whether the first verdict still answers. By hand. */
const between = {
  nothing: true,
  "a new build of the same jobs": true,
  "main moved": true,
  "the check cannot be read": true,
  "an old verdict that was looked at in time": true,
  "another plan": false,
  "one job more": false,
  "another version of the reviewer's brief": false,
  "another reviewer": false,
  "the check was changed by hand": false,
  "the check cannot be read and the look is too old": undefined,
} as const;
// Plants: reuse any verdict on the commit; end a verdict by its own age; write the check back when it was changed by hand.
it.effect.prop(
  "V8 a second request is answered by the first one's verdict only while nothing it was given on has changed and the host shows it",
  {
    what: Schema.Literals(
      Object.keys(between) as [keyof typeof between, ...(keyof typeof between)[]],
    ),
    first: Schema.Literals(["approved", "changes", "unclear"]),
  },
  ({ what, first }) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const commit = yield* w.build();
        const says = {
          approved: { _tag: "approved" },
          changes: { _tag: "changes", notes },
          unclear: { _tag: "none", why: "unclear" },
        } as const;
        script.says = () => says[first];
        const answers = {
          approved: approved(commit),
          changes: changes(commit),
          unclear: stuck("unclear"),
        };
        expect(yield* asked(w, "r1", commit)).toEqual(answers[first]);
        const old = yield* w.checkOf(commit);
        // From here on every bought turn says this.
        script.says = () => ({ _tag: "changes", notes: ["Second."] });
        let by = "scout";
        switch (what) {
          case "a new build of the same jobs":
            yield* w.builds.add(commit);
            break;
          case "main moved":
            yield* w.commitOn("main");
            break;
          case "the check cannot be read":
            script.looks = false;
            break;
          case "an old verdict that was looked at in time":
            yield* TestClock.adjust("10 hours");
            break;
          case "another plan":
            yield* w.move("plan");
            break;
          case "one job more":
            script.jobs = script.jobs.map((job) => ({ ...job, counts: true }));
            break;
          case "another version of the reviewer's brief":
            script.brief = "v2";
            break;
          case "another reviewer":
            by = "ranger";
            break;
          case "the check was changed by hand":
            yield* w.postByHand(commit);
            break;
          case "the check cannot be read and the look is too old":
            script.looks = false;
            yield* TestClock.adjust("2 minutes");
            break;
        }
        const answer = yield* answered(w, "r2", commit, { by });
        const isReused = first === "unclear" ? false : between[what];
        // Without a look a bought verdict cannot be published yet either.
        if (isReused === undefined || (!isReused && !script.looks)) {
          expect(answer).toBeUndefined();
          expect(w.posted).toHaveLength(1);
          return;
        }
        expect(answer).toEqual(
          isReused ? answers[first] : { _tag: "changes", commit, notes: ["Second."] },
        );
        expect(w.paid).toHaveLength(isReused ? 1 : 2);
        expect(w.posted).toHaveLength(isReused ? 1 : 2);
        if (isReused) expect(yield* w.checkOf(commit)).toEqual(old);
      }),
    ),
  { ...depth(50, 300), timeout: 180_000 },
);

// Plants: save the request after the send; take a new reference after a restart; post again without a look; let two requests buy at once.
it.effect.prop(
  "V10 one request is at most one paid turn and one published verdict, wherever the host stops and whatever reply is lost",
  {
    at: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
    when: Schema.Literals(["before", "after"]),
    send: Schema.Literals(["ok", "lost"]),
    post: Schema.Literals(["ok", "lost", "down"]),
    two: Schema.Boolean,
  },
  ({ at, when, send, post, two }) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const commit = yield* w.build();
        if (send === "lost") script.sends.push("lost");
        if (post !== "ok") script.posts.push(post);
        const hit = yield* w.stopAt(at, when);
        const ids = two ? ["r1", "r2"] : ["r1"];
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ask = yield* w.open();
            const all = yield* Effect.forEach(ids, (id) => ask(id, commit));
            // A run with fewer calls than this ends by itself.
            yield* inTime(Effect.raceFirst(hit, Effect.all(all, { concurrency: "unbounded" })));
          }),
        );
        w.goOn();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ask = yield* w.open();
            const all = yield* Effect.forEach(ids, (id) => ask(id, commit));
            expect(yield* inTime(Effect.all(all, { concurrency: "unbounded" }))).toEqual(
              ids.map(() => approved(commit)),
            );
          }),
        );
        expect(w.paid).toEqual([commit]);
        expect(w.posted).toEqual([{ commit, state: "Passed" }]);
        expect(w.answers).toHaveLength(ids.length);
      }),
    ),
  { ...depth(60, 800), timeout: 180_000 },
);

const unclear = { _tag: "none", why: "unclear" } as const;
const line = {
  cut: "No verdict. The reviewer's turn was cut off.",
  stopped: "No verdict. The reviewer stopped before it was done.",
  unclear: "No verdict. The reviewer gave no clear verdict.",
} as const;
// Plants: take "not yet" for a failed turn; publish a turn that nobody paid for.
it.effect.each([
  { what: "approved", says: { _tag: "approved" } as const },
  { what: "changes", says: { _tag: "changes", notes } as const },
  { what: "cut", says: { _tag: "none", why: "cut" } as const },
  { what: "stopped", says: { _tag: "none", why: "stopped" } as const },
  { what: "unclear", says: unclear },
  { what: "a blank note", says: { _tag: "changes", notes: [" "] } as const },
  {
    what: "too many words",
    says: { _tag: "changes", notes: ["a".repeat(60_000)] } as const,
  },
])(
  "V11 $what: while the turn has no answer the request waits, also after a restart, and pays once",
  ({ what, says }) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const commit = yield* w.build();
        w.script.says = () => undefined;
        expect(yield* answered(w, "r1", commit)).toBeUndefined();
        expect(yield* answered(w, "r1", commit)).toBeUndefined();
        expect(yield* w.checkOf(commit)).toBeUndefined();
        expect(yield* kindsOf(w)).toEqual(["asked"]);
        w.finish(says);
        const answer = yield* asked(w, "r1", commit);
        expect(w.paid).toHaveLength(1);
        const check = yield* w.checkOf(commit);
        if (what === "approved") {
          expect(answer).toEqual(approved(commit));
          expect(check?.state).toBe("Passed");
          return;
        }
        expect(check?.state).toBe("Failed");
        if (what === "changes") {
          expect(answer).toEqual(changes(commit));
          return;
        }
        const why = what === "cut" || what === "stopped" ? what : "unclear";
        expect(answer).toEqual(stuck(why));
        expect(check?.summary).toBe(line[why]);
      }),
    ),
);
it.effect.each(["asker", "payer", "start"] as const)(
  "V11 a turn that is refused for its %s pays nothing, leaves no check, and the next request asks again",
  (why) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const commit = yield* w.build();
        w.script.refuses = why;
        expect(yield* asked(w, "r1", commit)).toEqual(stuck(why));
        expect(yield* asked(w, "r1", commit)).toEqual(stuck(why));
        expect(yield* spent(w)).toMatchObject({ paid: 0, posted: 0, asked: 1 });
        w.script.refuses = undefined;
        expect(yield* asked(w, "r2", commit)).toEqual(approved(commit));
      }),
    ),
);

it.effect(
  "V11 vector: a request that joins an open turn asks for itself when that one is refused",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const commit = yield* w.build();
        // The first one's process ends before its turn is sent.
        const hit = yield* w.stopAt("send", "before");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ask = yield* w.open();
            void (yield* ask("r1", commit));
            yield* inTime(hit);
          }),
        );
        w.goOn();
        w.script.refuses = "asker";
        w.script.refusesOnce = true;
        expect(yield* asked(w, "r2", commit)).toEqual(approved(commit));
        expect(w.paid).toHaveLength(1);
      }),
    ),
);

it.effect.each(["approved", "changes", "cut"] as const)(
  "V12 a verdict (%s) on one commit says nothing of the next: it needs its own turn",
  (first) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        w.script.says = () =>
          first === "approved"
            ? { _tag: "approved" }
            : first === "changes"
              ? { _tag: "changes", notes }
              : { _tag: "none", why: "cut" };
        yield* asked(w, "r1", c1);
        const c2 = yield* w.build();
        w.script.says = () => ({ _tag: "approved" });
        expect(yield* asked(w, "r2", c2)).toEqual(approved(c2));
        expect(w.paid).toEqual([c1, c2]);
        expect(yield* asked(w, "r3", c1)).toEqual(stuck("newer"));
      }),
    ),
);

const programs = [
  "/packs/fabrika/changerequest",
  "/packs/fabrika/ci",
  "/packs/fabrika/deliver",
  "/packs/fabrika/work/edit",
  "/packs/other/review",
] as const;
// Plant: check the right only at the post.
it.effect.each(programs)("V13 %s gets no turn and no check, whatever rows there are", (name) =>
  local(
    Effect.gen(function* () {
      const w = yield* world;
      const commit = yield* w.build();
      const ask = yield* w.open(name);
      void (yield* ask("r1", commit));
      yield* settle;
      expect(w.answers[0]?.answer).toEqual(stuck("unpublished"));
      expect(yield* spent(w)).toMatchObject({ paid: 0, posted: 0, asked: 0 });
    }),
  ),
);
// Plant: post without the right once the verdict is saved.
it.effect(
  "V13 a right that is gone after the turn keeps the check away, and the saved verdict is published once it is back",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const commit = yield* w.build();
        script.says = () => undefined;
        expect(yield* answered(w, "r1", commit)).toBeUndefined();
        w.finish({ _tag: "approved" });
        const rows = script.relationships;
        script.relationships = [];
        expect(yield* asked(w, "r1", commit)).toEqual(stuck("unpublished"));
        expect(w.posted).toEqual([]);
        expect(yield* kindsOf(w)).toContain("verdict");
        script.relationships = rows;
        expect(yield* asked(w, "r2", commit)).toEqual(approved(commit));
        expect(w.posted).toHaveLength(1);
        expect(w.paid).toHaveLength(1);
      }),
    ),
);
it.effect.each(["refused", "no commit"] as const)(
  "V13 vector: a host that says no to the check (%s) is told, and the verdict stays",
  (fault) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const commit = yield* w.build();
        w.script.posts.push(fault);
        expect(yield* asked(w, "r1", commit)).toEqual(stuck("unpublished"));
        expect(yield* asked(w, "r2", commit)).toEqual(approved(commit));
        expect(w.paid).toHaveLength(1);
      }),
    ),
);

// Plants: take the change's newest verdict; answer with the newest commit of the change.
it.effect.prop(
  "V15 an answer is about the commit that was asked for and holds the verdict on that one, also when the change moves on",
  {
    first: Schema.Literals(["approved", "changes"]),
    second: Schema.Literals(["approved", "changes"]),
    /** Whether the second commit has a saved verdict before the request. */
    reused: Schema.Boolean,
    two: Schema.Boolean,
    newer: Schema.Boolean,
    restart: Schema.Boolean,
  },
  ({ first, second, reused, two, newer, restart }) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const answerOf = (kind: typeof first, commit: CommitId) =>
          kind === "approved" ? approved(commit) : changes(commit);
        const saidOf = (kind: typeof first) =>
          kind === "approved"
            ? ({ _tag: "approved" } as const)
            : ({ _tag: "changes", notes } as const);
        const c1 = yield* w.build();
        script.says = () => saidOf(first);
        expect(yield* asked(w, "r1", c1)).toEqual(answerOf(first, c1));
        const c2 = yield* w.build();
        const ids = two ? ["r2", "r3"] : ["r2"];
        script.says = () => (restart && !reused ? undefined : saidOf(second));
        // It comes once every request has its row: one whose checks still run is told of the newer commit.
        if (newer)
          script.during = Effect.sleep("1 second").pipe(
            Effect.andThen(kindsOf(w)),
            Effect.repeat({
              until: (rows) =>
                rows.filter((tag) => tag === "asked" || tag === "joined").length > ids.length,
            }),
            Effect.andThen(w.build()),
          );
        if (reused) {
          const during = script.during;
          script.during = Effect.void;
          expect(yield* asked(w, "earlier", c2)).toEqual(answerOf(second, c2));
          script.during = during;
        }
        const life = (rounds: number) =>
          Effect.scoped(
            Effect.gen(function* () {
              const ask = yield* w.open();
              const all = yield* Effect.forEach(ids, (id) => ask(id, c2));
              if (rounds === 1) return yield* settle;
              return yield* inTime(Effect.all(all));
            }),
          );
        if (restart) {
          yield* life(1);
          if (!reused) w.finish(saidOf(second));
        }
        const answers = yield* life(2);
        expect(answers).toEqual(ids.map(() => answerOf(second, c2)));
        expect(w.paid).toEqual([c1, c2]);
        expect(w.posted.map(({ commit }) => commit)).toEqual([c1, c2]);
      }),
    ),
  { ...depth(40, 300), timeout: 180_000 },
);

// Plant: leave the second look at the ticket out.
it.effect.each(["words", "plan", "jobs"] as const)(
  "V15 vector: the %s that change during the turn end the request, and the verdict is published with what it was given on",
  (what) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const commit = yield* w.build();
        script.says = () => undefined;
        expect(yield* answered(w, "r1", commit)).toBeUndefined();
        if (what === "jobs") script.jobs = script.jobs.map((job) => ({ ...job, counts: true }));
        else yield* w.move(what);
        w.finish({ _tag: "approved" });
        expect(yield* asked(w, "r1", commit)).toEqual(stuck("changed"));
        const check = yield* w.checkOf(commit);
        expect(check?.state).toBe("Passed");
        expect(check?.summary).toContain("Passing jobs: lint, tests");
      }),
    ),
);

it.effect(
  "V10 vector: an asker without access buys no turn, and one that was bought goes to its end unheard",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const commit = yield* w.build();
        script.asker = "Lost";
        expect(yield* answered(w, "r1", commit)).toBeUndefined();
        expect(yield* spent(w)).toMatchObject({ paid: 0, asked: 0 });
        script.asker = "Live";
        script.says = () => undefined;
        expect(yield* answered(w, "r1", commit)).toBeUndefined();
        script.asker = "Lost";
        w.finish({ _tag: "approved" });
        expect(yield* answered(w, "r1", commit)).toBeUndefined();
        expect(w.posted).toHaveLength(1);
        script.asker = "Live";
        expect(yield* asked(w, "r1", commit)).toEqual(approved(commit));
        expect(w.paid).toHaveLength(1);
      }),
    ),
);

// Plant: count a passed `review` as a person's yes, in the queue of the local code host.
it.effect.prop(
  "V14 a verdict stands in for no required check and for no person: the queue asks for both as before",
  {
    verdict: Schema.Literals(["none", "approved", "changes"]),
    ci: Schema.Literals(["Passed", "Failed"]),
    /** Whether the change touches a file of CI, which a person has to approve. */
    guarded: Schema.Boolean,
    person: Schema.Boolean,
  },
  ({ verdict, ci, guarded, person }) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const made = yield* w.commit({ ci, folder: guarded ? ".github/" : "src/" });
        yield* w.edit(agents.forge, w.ticket, w.root, [made.tree]);
        yield* w.push(made);
        yield* w.builds.add(made.commit);
        const { commit } = made;
        if (verdict !== "none") {
          w.script.says = () =>
            verdict === "approved" ? { _tag: "approved" } : { _tag: "changes", notes };
          yield* asked(w, "r1", commit);
          expect((yield* w.checkOf(commit))?.state).toBe(
            verdict === "approved" ? "Passed" : "Failed",
          );
        }
        if (person) yield* w.approve(w.change(), commit);
        const queued = yield* Effect.result(w.queue(w.change(), commit));
        const missing = [
          ...(ci === "Passed" ? [] : [{ _tag: "checks", names: ["ci"] }]),
          ...(guarded && !person ? [{ _tag: "review", paths: [".github/**"], person: true }] : []),
        ];
        expect(queued).toMatchObject(
          missing.length
            ? { _tag: "Failure", failure: { _tag: "NotReady", missing } }
            : { _tag: "Success" },
        );
      }),
    ),
  { ...depth(20, 100), timeout: 120_000 },
);
