// The laws of the host of `review` that need no real git: who may review, what is free, what is bought and how often, and what is published.
// The reviewer is a stand-in. The code host, the tickets and the rows are the product's own, over memory. Reviews.integration.test.ts has the
// rest.
import { NodeCrypto } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Build } from "@kalfa/ci";
import type { CommitId } from "@kalfa/git/CommitId";
import { Process } from "@kalfa/program";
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
import { versionOf } from "./RoleBriefs.test-support.ts";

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
/** Another program or a person put a commit in the place of the followed one, as this patch set of the only change here. */
const replaced = (commit: CommitId, patchSet: number) => ({
  _tag: "replaced",
  commit,
  change: 1,
  patchSet,
});
const failed = { _tag: "failed", why: "conflict" };
/** The job asks its `deliver` about a commit, which ends in this way. */
const ended = (
  w: World,
  commit: CommitId,
  end: Schema.JsonObject,
  how?: Parameters<World["follow"]>[1],
) => Effect.flatMap(w.follow(commit, how), ({ ends }) => ends(end));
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

/** Hands these requests to one life of the host, for a while. */
const life = (
  w: World,
  ids: readonly string[],
  commit: CommitId,
  options?: Parameters<typeof asked>[3],
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const ask = yield* w.open();
      for (const id of ids) void (yield* ask(id, commit, options));
      // What waits for the money's yes has not begun.
      for (let look = 0; look < 100 && w.script.isHeld; look++) yield* TestClock.adjust("1 second");
      yield* settle;
    }),
  );
/** A life that ends just before or after its next call of this name, or by itself when it never makes one. */
const lifeUntil = Effect.fnUntraced(function* (
  w: World,
  [name, when]: readonly [string, "before" | "after"],
  id: string,
  commit: CommitId,
) {
  const hit = yield* w.stopAt(name, when);
  yield* Effect.scoped(
    Effect.gen(function* () {
      const ask = yield* w.open();
      const over = yield* ask(id, commit);
      yield* inTime(Effect.raceFirst(hit, over));
    }),
  );
  w.goOn();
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
  brief: ["no planner brief", "no builder brief", "no reviewer brief"],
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
  "no planner brief": "no_planner_brief",
  "no builder brief": "no_builder_brief",
  "no reviewer brief": "no_reviewer_brief",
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
      brief: choose(checks.brief),
      authors: choose(checks.authors),
      right: choose(checks.right),
      size: choose(checks.size),
    }),
    refused: Schema.Boolean,
  },
  ({ broken, refused }: { readonly broken: Broken; readonly refused: boolean }) =>
    local(
      Effect.gen(function* () {
        const w = yield* worldOf(broken.plan !== "no plan");
        // Nobody was asked to build, so it says nothing of this change.
        if (refused) yield* w.edit(agents.scout, w.ticket, w.root, "refused");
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
        if (broken.brief !== fine)
          script.noBrief = (
            {
              "no planner brief": "planner",
              "no builder brief": "builder",
              "no reviewer brief": "reviewer",
            } as const
          )[broken.brief];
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
    refused: Schema.Boolean,
  },
  ({ what, first, refused }) =>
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
        if (refused) yield* w.edit(agents.ranger, w.ticket, w.root, "refused");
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
            script.brief = versionOf("You review, with care.");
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
  unclear: "No verdict. The reviewer's answer was not in the asked form, so nothing was judged.",
} as const;
// Plants: take "not yet" for a failed turn; publish a turn that nobody paid for.
it.effect.each([
  { what: "approved", says: { _tag: "approved" } as const },
  { what: "changes", says: { _tag: "changes", notes } as const },
  { what: "cut", says: { _tag: "none", why: "cut" } as const },
  { what: "stopped", says: { _tag: "none", why: "stopped" } as const },
  { what: "unclear", says: unclear },
  { what: "another form", says: { ...unclear, began: "It looks good" } },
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
        expect(yield* kindsOf(w)).toEqual(["asked", "sent"]);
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
        // How it began is on the check alone. The answer goes to the room, and names no more than the kind.
        expect(check?.summary).toBe(
          line[why] + (what === "another form" ? "\nIt began with: It looks good" : ""),
        );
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

/** The money's yes cannot be had until another request joined the turn, and for some looks more. Then this happens. */
const holdUntilJoined = (w: World, then: Effect.Effect<unknown, unknown>) => {
  let looks = 0;
  w.script.isHeld = true;
  w.script.held = Effect.gen(function* () {
    if (!(yield* kindsOf(w)).includes("joined") || ++looks < 4) return;
    w.script.isHeld = false;
    yield* then;
  });
};
// Plants: ask for the first asker as another process; take one without access for one that is gone; wait for one that is gone.
it.effect.each([
  { first: "is refused", turns: 2 },
  { first: "is gone", turns: 2 },
  { first: "loses access for a while", turns: 1 },
  { first: "has to wait for the money's yes", turns: 1 },
] as const)(
  "V11 vector: a request that joined an unsent turn leaves it to its first asker, and asks for itself only when that one $first",
  ({ first, turns }) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const commit = yield* w.build();
        // The first one's process ends before its turn is sent.
        yield* lifeUntil(w, ["take", "before"], "r1", commit);
        if (first === "is gone") script.gone.add("r1");
        if (first === "is refused") {
          script.refuses = "asker";
          script.refusesOnce = true;
        }
        if (first === "loses access for a while") {
          script.lost.add("r1");
          yield* life(w, ["r1", "r2"], commit);
          expect(w.answers).toEqual([]);
          expect(yield* kindsOf(w)).toEqual(["asked", "joined"]);
          script.lost.clear();
        }
        if (first === "has to wait for the money's yes") holdUntilJoined(w, Effect.void);
        yield* life(w, ["r1", "r2"], commit);
        const answers = new Map(w.answers.map(({ id, answer }) => [id, answer]));
        expect(answers.get("r2")).toEqual(approved(commit));
        expect(answers.get("r1")).toEqual(
          first === "is gone"
            ? undefined
            : first === "is refused"
              ? stuck("asker")
              : approved(commit),
        );
        expect(w.paid).toHaveLength(1);
        expect(w.turns.size).toBe(turns);
        const ends = (yield* w.rows).filter(({ _tag }) => _tag === "failed");
        expect(ends).toMatchObject(
          turns === 1 ? [] : [{ request: "r1", why: first === "is gone" ? "start" : "asker" }],
        );
      }),
    ),
);

// Plant: keep the first turn that a request joined.
it.effect(
  "V11 vector: a request that joined a second turn is answered by that one after a restart",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const { script } = w;
        const commit = yield* w.build();
        yield* lifeUntil(w, ["take", "before"], "r1", commit);
        yield* life(w, ["r2"], commit);
        script.gone.add("r1");
        script.says = () => undefined;
        // It ends the first turn, whose asker is gone, and buys its own.
        yield* life(w, ["r3"], commit);
        yield* life(w, ["r2"], commit);
        expect(w.answers).toEqual([]);
        yield* w.build();
        w.finish({ _tag: "approved" });
        yield* life(w, ["r2"], commit);
        expect(w.answers).toEqual([{ id: "r2", answer: approved(commit) }]);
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

// Plant: look for an older commit only in the history of the newest one.
it.effect("V12 vector: a commit that a forced push took off the branch is an older one too", () =>
  local(
    Effect.gen(function* () {
      const w = yield* world;
      const c1 = yield* w.build();
      const { commit: c2 } = yield* w.commit({ amends: true });
      expect(yield* w.git.isAncestor(c1, c2)).toBe(false);
      expect(yield* asked(w, "r1", c1)).toEqual(stuck("newer"));
      expect(w.paid).toEqual([]);
    }),
  ),
);

/**
 * Who asked about which commit before the review of c1, and what comes of that review. By hand. `told`: the reason. `left`: nothing, since
 * the job hears the rest from its `deliver`. `waits`: nothing yet.
 */
const asks: readonly (readonly [
  who: string,
  ask: (w: World, c1: CommitId, c2: CommitId) => Effect.Effect<unknown, unknown>,
  comes: "told" | "left" | "waits",
])[] = [
  [
    "its job's `deliver`, to follow it, which told of c2",
    (w, c1, c2) => ended(w, c1, replaced(c2, 2)),
    "left",
  ],
  [
    "its job's `deliver`, to land it, which told of c2",
    (w, c1, c2) => ended(w, c1, replaced(c2, 2), { input: "ready" }),
    "left",
  ],
  [
    "its job's `deliver`, and the job pushed c2 itself",
    (w, c1, c2) => ended(w, c1, { _tag: "own", commit: c2 }),
    "left",
  ],
  [
    "its job's `deliver`, to land it, which failed before c2 came",
    (w, c1) => ended(w, c1, failed, { input: "ready" }),
    "told",
  ],
  [
    "its job's `deliver`, to land it, which failed, and to follow it, which has no end yet",
    (w, c1) => Effect.andThen(w.follow(c1), ended(w, c1, failed, { input: "ready" })),
    "waits",
  ],
  [
    "its job's `deliver`, which was taken out of the queue",
    (w, c1) => ended(w, c1, { _tag: "withdrawn", account: null }, { input: "ready" }),
    "told",
  ],
  [
    "its job's `deliver`, which told of a commit on another change",
    (w, c1, c2) => ended(w, c1, { ...replaced(c2, 2), change: 2 }),
    "told",
  ],
  ["its job's `deliver`, which has no end yet", (w, c1) => w.follow(c1), "waits"],
  [
    "its job's `deliver`, twice, and the second has no end yet",
    (w, c1) => Effect.andThen(ended(w, c1, failed), w.follow(c1)),
    "waits",
  ],
  ["nobody", () => Effect.void, "told"],
  [
    "its job's `deliver`, about the newer one alone",
    (w, _c1, c2) => ended(w, c2, replaced(c2, 2)),
    "told",
  ],
  [
    "the `deliver` of another job",
    (w, c1, c2) => Effect.flatMap(w.job(), (by) => ended(w, c1, replaced(c2, 2), { by })),
    "told",
  ],
  [
    "another program of its job",
    (w, c1, c2) => ended(w, c1, replaced(c2, 2), { program: "/packs/fabrika/ci" }),
    "told",
  ],
  [
    "its job's `deliver`, which turned the message away",
    (w, c1) => Effect.flatMap(w.follow(c1), ({ turnedAway }) => turnedAway),
    "told",
  ],
];
// Plants: leave every covered commit to `deliver`; leave none; leave one before `deliver` has ended, or by any end that it has; take the
// sends of any job, of any program or about any commit; count a message that was turned away.
it.effect.each(asks)(
  "V17 a commit that a newer one covers buys no turn, and only a job that heard of the newer one hears nothing from here. Asked before: %s",
  ([, ask, comes]) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        yield* w.numbered;
        const c2 = yield* w.build();
        yield* w.numbered;
        yield* ask(w, c1, c2);
        expect(yield* answered(w, "r1", c1)).toEqual(comes === "told" ? stuck("newer") : undefined);
        expect(yield* kindsOf(w)).toEqual(comes === "left" ? ["left"] : []);
        expect(yield* spent(w)).toEqual({ paid: 0, turns: 0, posted: 0, asked: 0 });
      }),
    ),
);

// A script that follows nothing before a review, as main's was, hears each push from the `deliver` it asked to land c1, and never again from
// that one. Plant: count an end from before c1 was put back.
it.effect.each(["replaced", "own"] as const)(
  "V17 vector: `deliver` ended c1 as %s, c1 was put back, and a third commit covers it: the job hears that from here",
  (how) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        yield* w.numbered;
        const c2 = yield* w.build();
        yield* w.numbered;
        const end = how === "own" ? { _tag: "own", commit: c2 } : replaced(c2, 2);
        yield* ended(w, c1, end, { input: "ready" });
        yield* w.putBack(c2, c1);
        yield* w.numbered;
        yield* w.build();
        expect(yield* answered(w, "r1", c1)).toEqual(stuck("newer"));
      }),
    ),
);

// `deliver` never tells a push that was undone before it looked, so this is the only one who can. Plant: leave it to `deliver` at once.
it.effect.each(["the same life", "another life"] as const)(
  "V17 vector: a push that is undone before `deliver` tells of it lets the review go on in %s, with one turn and one answer",
  (when) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        const c2 = yield* w.build();
        yield* w.follow(c1);
        if (when === "another life") {
          expect(yield* answered(w, "r1", c1)).toBeUndefined();
          yield* w.putBack(c2, c1);
          expect(yield* asked(w, "r1", c1)).toEqual(approved(c1));
        } else
          yield* Effect.scoped(
            Effect.gen(function* () {
              const ask = yield* w.open();
              const answer = yield* ask("r1", c1);
              yield* settle;
              expect(w.answers).toEqual([]);
              yield* w.putBack(c2, c1);
              expect(yield* inTime(answer)).toEqual(approved(c1));
            }),
          );
        expect(w.paid).toEqual([c1]);
        expect(w.answers).toHaveLength(1);
      }),
    ),
);

// Plant: save no `left` row.
it.effect.each(["the ticket changes", "the newer one is merged", "the change is closed"] as const)(
  "V17 a request that was left to `deliver` stays so after a restart, also when %s: the job works on the newer commit by then",
  (what) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        yield* w.numbered;
        const c2 = yield* w.build();
        yield* ended(w, c1, replaced(c2, 2));
        expect(yield* answered(w, "r1", c1)).toBeUndefined();
        if (what === "the ticket changes") yield* w.move("words");
        else if (what === "the change is closed") yield* w.close(w.change());
        else yield* w.mergeByHand(w.change(), w.root);
        expect(yield* answered(w, "r1", c1)).toBeUndefined();
        expect(yield* kindsOf(w)).toEqual(["left"]);
      }),
    ),
);

/** Its `deliver` verified the merge of this one, which the project saves as that row alone. */
const landed = (w: World, commit: CommitId) =>
  Effect.flatMap(w.follow(commit, { input: "ready" }), ({ lands }) => lands(commit, w.root));
/** By hand: whether the job hears of a merge of c2 from its own `deliver`, by what it asked there before. */
const merges: readonly (readonly [
  what: string,
  ask: (w: World, c1: CommitId, c2: CommitId) => Effect.Effect<unknown, unknown>,
  leaves: boolean,
])[] = [
  ["follows that one", (w, _c1, c2) => w.follow(c2, { input: "ready" }), true],
  ["was told of that one", (w, c1, c2) => ended(w, c1, replaced(c2, 2)), true],
  ["was told that the older one failed", (w, c1) => ended(w, c1, failed), false],
  ["was told that this one failed", (w, _c1, c2) => ended(w, c2, failed), false],
  ["was told that this one landed", (w, _c1, c2) => landed(w, c2), true],
  ["follows the older one alone, and was told nothing", (w, c1) => w.follow(c1), false],
  ["follows nothing", () => Effect.void, false],
];
// The job hears of a merge from `deliver`, and that can come later than this look. Plants: say `closed` for each merged change; for none.
it.effect.each(merges)(
  "V17 vector: the newer commit was merged, and the review of the older one ends the job only when its `deliver` does not. The job %s",
  ([, ask, leaves]) =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        yield* w.numbered;
        const c2 = yield* w.build();
        yield* ask(w, c1, c2);
        yield* w.numbered;
        yield* w.mergeByHand(w.change(), w.root);
        expect(yield* answered(w, "r1", c1)).toEqual(leaves ? undefined : stuck("closed"));
        expect(w.paid).toEqual([]);
      }),
    ),
);

// Plant: keep the turn open.
it.effect(
  "V17 vector: a push between the save of a turn and its prompt ends that turn unpaid once `deliver` tells of it, and the request stays without an answer, also after a stop in between",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        const delivery = yield* w.follow(c1);
        yield* lifeUntil(w, ["take", "before"], "r1", c1);
        yield* w.numbered;
        const c2 = yield* w.build();
        expect(yield* answered(w, "r1", c1)).toBeUndefined();
        expect(yield* kindsOf(w)).toEqual(["asked"]);
        yield* delivery.ends(replaced(c2, 2));
        for (const _life of [1, 2]) {
          expect(yield* answered(w, "r1", c1)).toBeUndefined();
          expect(yield* kindsOf(w)).toEqual(["asked", "failed", "left"]);
        }
        expect(w.paid).toEqual([]);
      }),
    ),
);

// Plant: save the end of the turn alone, and that nothing comes of the request a moment later.
it.effect(
  "V17 vector: wherever a life stops, a turn that ended for a push has no word for its job in the next life",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const c1 = yield* w.build();
        yield* lifeUntil(w, ["take", "before"], "r1", c1);
        yield* w.numbered;
        const c2 = yield* w.build();
        yield* ended(w, c1, replaced(c2, 2));
        // Each life gets one call further than the one before, so one of them stops just after the end is saved.
        let at = 0;
        while ((yield* kindsOf(w)).length === 1) {
          void (yield* w.stopAt(++at, "after"));
          expect(yield* answered(w, "r1", c1)).toBeUndefined();
          w.goOn();
        }
        expect(at).toBeGreaterThan(1);
        expect(yield* answered(w, "r1", c1)).toBeUndefined();
        expect(yield* kindsOf(w)).toEqual(["asked", "failed", "left"]);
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

/**
 * What can change under a request, and by hand what is told of it. `fresh`: the request has no turn of its own then, so every check is made
 * from the start. `own`: its turn is saved and was not sent. `after`: its turn was sent, or may have been. Undefined: it waits. `lives`: only
 * a restart sees it.
 */
const news: Readonly<
  Record<
    string,
    {
      readonly change: (w: World) => Effect.Effect<unknown, unknown>;
      readonly fresh?: string;
      readonly own?: string;
      readonly after?: string;
      readonly lives?: true;
      /** No row of the project says it, so the transaction that saves a turn cannot see it. */
      readonly isElsewhere?: true;
      /** Nothing is published of a turn that was sent. */
      readonly silences?: true;
    }
  >
> = {
  nothing: { change: () => Effect.void, fresh: "approved", own: "approved", after: "approved" },
  "the reviewer is asked to build": {
    change: (w) => w.edit(agents.scout, w.ticket, w.root, "open"),
    fresh: "author",
    own: "author",
    after: "author",
    silences: true,
  },
  "a push without an answer": {
    change: (w) =>
      Effect.gen(function* () {
        const made = yield* w.commit();
        yield* w.edit(agents.forge, w.ticket, w.root, [made.tree]);
        yield* w.push(made, { answered: false });
      }),
    silences: true,
  },
  "a newer commit": {
    change: (w) => w.build(),
    fresh: "newer",
    own: "newer",
    after: "approved",
    isElsewhere: true,
  },
  "the change is closed": {
    change: (w) => w.close(w.change()),
    fresh: "closed",
    own: "closed",
    after: "approved",
    isElsewhere: true,
  },
  "the job ends": {
    change: (w) => w.endings.ended(w.asking.owner),
    fresh: "ticket",
    own: "changed",
    after: "approved",
  },
  // Another job had it in between, so the reservation is a new one.
  "the job loses the ticket and takes it again": {
    change: (w) =>
      Effect.gen(function* () {
        const other = yield* w.job();
        const brief = yield* w.brief(w.ticket);
        yield* w.endings.ended(w.asking.owner);
        expect(yield* w.take(other, brief)).toMatchObject({ _tag: "held" });
        yield* w.endings.ended(other.owner);
        yield* w.endings.released(other.owner);
        yield* w.asking.restart(Process.Pid.make("again"));
        expect(yield* w.take(w.asking, brief)).toMatchObject({ _tag: "held" });
      }),
    fresh: "approved",
    own: "changed",
    after: "approved",
  },
  "the ticket's words": {
    change: (w) => w.move("words"),
    fresh: "plan",
    own: "changed",
    after: "changed",
  },
  // A request without a turn of its own then gets one on the new plan.
  "another plan": {
    change: (w) => w.move("plan"),
    fresh: "approved",
    own: "changed",
    after: "changed",
  },
  "one job more": {
    change: ({ script }) =>
      Effect.sync(() => {
        script.jobs = script.jobs.map((job) => ({ ...job, counts: true }));
      }),
    fresh: "approved",
    own: "changed",
    after: "changed",
    lives: true,
  },
  "a job that never ran counts now": {
    change: ({ script }) =>
      Effect.sync(() => {
        script.jobs = [...script.jobs, { name: Build.JobName.make("slow"), counts: true }];
      }),
    fresh: "build",
    own: "changed",
    after: "changed",
    lives: true,
  },
  "the right is taken away": {
    change: ({ script }) =>
      Effect.sync(() => {
        script.relationships = [];
      }),
    fresh: "unpublished",
    own: "unpublished",
    after: "unpublished",
    lives: true,
    silences: true,
  },
  "the asker loses access": {
    change: ({ script }) =>
      Effect.sync(() => {
        script.asker = "Lost";
      }),
  },
};
const moments = [
  "between the check and the save",
  "saved and not sent",
  "between the last check and the row that lets it go",
  "marked as sent, and its prompt did not leave yet",
  "while the turn runs",
  "ended and not published",
  "at a reuse",
] as const;
const askers = ["first run", "restart", "joined", "joined, and the first one is gone"] as const;
/** Whether the change comes inside a life. */
const isWithinLife = (when: (typeof moments)[number], who: (typeof askers)[number]) =>
  who === "first run" ||
  when === "between the last check and the row that lets it go" ||
  (who.startsWith("joined") &&
    when !== "while the turn runs" &&
    when !== "at a reuse" &&
    !(who !== "joined" && when === "saved and not sent"));

// One law for each asker, so that each keeps well inside its time.
// Plants: save the `sent` row without another look at the project's rows; leave the reservation's version out; send a saved turn without the checks; save `sent` after the prompt; judge a turn with `sent` again; leave the authors, the change, the right, the ticket's inputs or the asker out of them; save
// nothing of a turn that they end; check nothing in the transaction that saves the turn; look for the authors only before the turn; end a
// turn that was sent because a newer commit came; let whoever joined it answer with the word of a turn that was never sent.
for (const who of askers)
  it.effect.prop(
    `V16 every free check is true at the moment of sending, and its reviewer wrote none of the code at the moment its verdict is published or passed on (${who})`,
    {
      what: Schema.Literals(Object.keys(news) as [string, ...string[]]),
      when: Schema.Literals(moments),
    },
    ({ what: drawn, when }) =>
      local(
        Effect.gen(function* () {
          const what = news[drawn]!.lives && isWithinLife(when, who) ? "nothing" : drawn;
          const { change, silences, isElsewhere, ...told } = news[what]!;
          const w = yield* world;
          const { script } = w;
          const commit = yield* w.build();
          const now = change(w);
          const isJoined = who.startsWith("joined");
          const id = isJoined ? "r2" : "r1";
          /** The first one ends once its turn is saved. */
          const leave = Effect.sync(() => {
            if (who === "joined, and the first one is gone") script.gone.add("r1");
          });
          const silent = () => undefined;
          const approves = script.says;
          /** Which of the three words holds in this cell. */
          let column: "fresh" | "own" | "after" = "after";
          switch (when) {
            case "between the check and the save":
              column = "fresh";
              if (who === "restart") {
                yield* lifeUntil(w, ["issue", "after"], "r1", commit);
                yield* now;
              } else w.meet("issue", now);
              yield* life(w, isJoined ? ["r1", "r2"] : ["r1"], commit);
              break;
            case "saved and not sent":
              // The one that joined it then asks for itself.
              column = isJoined ? "fresh" : "own";
              if (who !== "first run") yield* lifeUntil(w, ["take", "after"], "r1", commit);
              yield* leave;
              if (!isWithinLife(when, who)) yield* now;
              else if (who === "joined")
                holdUntilJoined(
                  w,
                  Effect.sync(() => w.meet("take", now)),
                );
              else w.meet("take", now);
              yield* life(w, who === "joined" ? ["r1", "r2"] : [id], commit);
              break;
            case "between the last check and the row that lets it go": {
              // What no row of the project says is not seen any more, and the verdict is true of its own commit.
              column = isElsewhere ? "after" : isJoined ? "fresh" : "own";
              // One that is gone has no last check, so here every first asker is there. Its asker is the last thing that is looked at before the row.
              const arm = Effect.sync(() =>
                w.meet(
                  "take",
                  Effect.sync(() => w.meet("asker r1", now)),
                ),
              );
              if (who !== "first run") yield* lifeUntil(w, ["take", "after"], "r1", commit);
              if (isJoined) holdUntilJoined(w, arm);
              else yield* arm;
              yield* life(w, isJoined ? ["r1", "r2"] : ["r1"], commit);
              break;
            }
            case "marked as sent, and its prompt did not leave yet":
            case "ended and not published": {
              const call = when === "ended and not published" ? "look" : "send";
              if (who !== "first run") yield* lifeUntil(w, [call, "before"], "r1", commit);
              yield* leave;
              if (isWithinLife(when, who)) w.meet(call, now);
              else yield* now;
              yield* life(w, [id], commit);
              break;
            }
            case "while the turn runs":
              if (who === "first run") script.during = now;
              else {
                script.says = silent;
                yield* life(w, ["r1"], commit);
                yield* leave;
                if (isJoined) yield* life(w, ["r2"], commit);
                yield* now;
                script.says = approves;
                w.finish({ _tag: "approved" });
              }
              yield* life(w, [id], commit);
              break;
            case "at a reuse":
              expect(yield* asked(w, "r0", commit)).toEqual(approved(commit));
              if (who === "first run") w.meet("look", now);
              else {
                if (who === "restart") column = "fresh";
                yield* lifeUntil(w, [isJoined ? "answer" : "look", "before"], id, commit);
                yield* now;
              }
              yield* life(w, [id], commit);
              break;
          }
          const isSent = column === "after" || when === "at a reuse";
          // A verdict that is on its commit already needs no right to be passed on.
          const isPassedOn = when === "at a reuse" && what === "the right is taken away";
          const word = column === "after" && isPassedOn ? "approved" : told[column];
          const shown = (why: string | undefined) =>
            why === undefined ? undefined : why === "approved" ? approved(commit) : stuck(why);
          const answer = () => w.answers.find((each) => each.id === id)?.answer;
          const cell = [what, when, who].join(", ");
          expect(answer(), cell).toEqual(shown(word));
          // A turn on the new inputs is a new one.
          const again =
            when === "at a reuse" &&
            column === "fresh" &&
            (what === "another plan" || what === "one job more");
          const bought = isSent ? (again ? 2 : 1) : word === "approved" ? 1 : 0;
          expect(w.paid, cell).toHaveLength(bought);
          const isKept = silences && column === "after" && when !== "at a reuse";
          expect(w.posted, cell).toHaveLength(isKept ? 0 : bought);
          const ends = (yield* w.rows).filter(({ _tag }) => _tag === "failed");
          const { own } = told;
          const isSaved =
            when === "saved and not sent" ||
            (when === "between the last check and the row that lets it go" && !isElsewhere) ||
            (when === "between the check and the save" && isElsewhere && who !== "restart");
          const isEnded = isSaved && own !== undefined && own !== "approved";
          if (when !== "saved and not sent" || who !== "joined, and the first one is gone")
            expect(ends, cell).toMatchObject(isEnded ? [{ why: own }] : []);
          else if (what === "nothing")
            // Nobody else can take it up. After a change nothing asks for it any more, so then it only stays unsent.
            expect(ends, cell).toMatchObject([{ request: "r1", why: "start" }]);
          if (what !== "the asker loses access") return;
          script.asker = "Live";
          yield* life(w, isJoined && !script.gone.has("r1") ? ["r1", "r2"] : [id], commit);
          expect(answer(), cell).toEqual(approved(commit));
          expect(w.paid, cell).toHaveLength(1);
          expect(w.posted, cell).toHaveLength(1);
        }),
      ),
    { ...depth(48, 475), timeout: 180_000 },
  );

it.effect(
  "V16 vector: a turn that was cut off leaves no check either once its agent was asked to build",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const commit = yield* w.build();
        w.script.says = () => ({ _tag: "none", why: "cut" });
        w.script.during = w.edit(agents.scout, w.ticket, w.root, "open");
        expect(yield* asked(w, "r1", commit)).toEqual(stuck("author"));
        expect(w.paid).toHaveLength(1);
        expect(w.posted).toEqual([]);
      }),
    ),
);

/** What a person leaves of the verdict on a commit. */
const leaves = {
  removed: {},
  "another state": { state: "Pending" },
  "another text": { state: "Passed", summary: "Approved by hand" },
} as const;
// Plants: go by the looks of any turn; save a look only when the commit's last one was another; put a verdict over a check that changed since
// the host first looked; save nothing before the post; write a verdict again when the host shows another check.
// One law for each place of a restart, since together they come close to the time of one.
for (const restart of [
  "none",
  "before the change",
  "between the change and the next look",
  "between the post and its row, with the change before the restart",
] as const)
  it.effect.prop(
    "V17 a verdict that a person took away or wrote over is never put back, whatever turns came before it and wherever the host stops (a restart: " +
      restart +
      ")",
    {
      /** The verdict of a turn before it on the same commit. */
      earlier: Schema.Literals(["none", "the same text", "another text"]),
      who: Schema.Literals(["the same agent", "another agent", "another agent with the same name"]),
      did: Schema.Literals(["nothing", "removed", "another state", "another text"]),
      /** Whether the host stops once more, before whatever it looks at or writes next. */
      twice: Schema.Boolean,
      isOld: Schema.Boolean,
      isRead: Schema.Boolean,
    },
    ({ earlier, who, did, twice, isOld, isRead }) =>
      local(
        Effect.gen(function* () {
          const w = yield* world;
          const { script } = w;
          const commit = yield* w.build();
          const by = who === "another agent" ? "ranger" : "scout";
          if (earlier !== "none") {
            script.says = () =>
              earlier === "the same text" ? { _tag: "approved" } : { _tag: "changes", notes };
            yield* asked(w, "r0", commit);
            // Otherwise its own verdict would answer.
            if (who === "the same agent")
              yield* w.postByHand(commit, { state: "Failed", summary: "Look again" });
          }
          if (who === "another agent with the same name")
            script.names.set("scout", { ...agents.ranger, name: agents.scout.name });
          script.says = () => ({ _tag: "approved" });
          const before = w.posted.length;
          const change = did === "nothing" ? Effect.void : w.postByHand(commit, leaves[did]);
          const ask = (id: string, maxAge: "1 minute" | "10 hours") =>
            life(w, [id], commit, { by, maxAge });
          const stopped = (name: string, when: "before" | "after") =>
            Effect.gen(function* () {
              const hit = yield* w.stopAt(name, when);
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const over = yield* (yield* w.open())("r1", commit, { by, maxAge: "10 hours" });
                  yield* inTime(Effect.raceFirst(hit, over));
                }),
              );
              w.goOn();
            });
          if (restart === "none") yield* ask("r1", "10 hours");
          else
            yield* restart.startsWith("between the post")
              ? stopped("post", "after")
              : stopped("answer", "before");
          if (restart === "before the change") yield* ask("r1", "10 hours");
          yield* change;
          if (twice) yield* stopped("look", "before");
          if (twice) yield* stopped("post", "before");
          yield* ask("r1", "10 hours");
          const cell = [earlier, who, did, restart, twice].join(", ");
          expect(w.answers.at(-1), cell).toEqual({ id: "r1", answer: approved(commit) });
          // The host had these very words on this commit already.
          const isThere = earlier === "the same text" && who === "another agent with the same name";
          const mine = () => w.posted.slice(before).filter(({ state }) => state === "Passed");
          expect(mine(), cell).toHaveLength(isThere ? 0 : 1);
          const check = yield* w.checkOf(commit);
          if (did !== "nothing")
            expect(check).toMatchObject(did === "removed" ? { state: "None" } : leaves[did]);
          const paid = w.paid.length;
          expect(paid, cell).toBe(earlier === "none" ? 1 : 2);

          // The next request of the same agent is answered by it only while it is there.
          script.says = () => ({ _tag: "changes", notes: ["Second."] });
          script.looks = isRead;
          if (isOld) yield* TestClock.adjust("2 minutes");
          yield* ask("r2", isOld ? "1 minute" : "10 hours");
          const answer = w.answers.find(({ id }) => id === "r2")?.answer;
          expect(mine(), cell).toHaveLength(isThere ? 0 : 1);
          if (isRead) {
            const stands = did === "nothing";
            expect(answer, cell).toEqual(
              stands ? approved(commit) : { _tag: "changes", commit, notes: ["Second."] },
            );
            expect(w.paid, cell).toHaveLength(stands ? paid : paid + 1);
            return;
          }
          // The change was seen only by a host that looked again after it. Any other host goes by its last look while that is young.
          const isSeen = did !== "nothing" && restart.startsWith("between the post") && !isThere;
          expect(answer, cell).toEqual(isOld || isSeen ? undefined : approved(commit));
        }),
      ),
    { ...depth(38, 375), timeout: 180_000 },
  );

// ---- one case for each guard that no crossed law can reach

it.effect("V6 vector: a job that holds two tickets has no one ticket to review", () =>
  local(
    Effect.gen(function* () {
      const w = yield* world;
      const commit = yield* w.build();
      const other = yield* w.file();
      expect(yield* w.take(w.asking, yield* w.brief(other))).toMatchObject({ _tag: "held" });
      expect(yield* answered(w, "r1", commit)).toEqual(stuck("ticket"));
      expect(yield* spent(w)).toMatchObject({ paid: 0, asked: 0 });
    }),
  ),
);
it.effect("V6 vector: a reservation ends with its job, whatever the ticket has", () =>
  local(
    Effect.gen(function* () {
      const w = yield* worldOf(false);
      const commit = yield* w.build();
      yield* w.endings.ended(w.asking.owner);
      expect(yield* answered(w, "r1", commit)).toEqual(stuck("ticket"));
      expect(yield* spent(w)).toMatchObject({ paid: 0, asked: 0 });
    }),
  ),
);
it.effect("V6 vector: nobody can say who wrote a change that another ticket's job pushed to", () =>
  local(
    Effect.gen(function* () {
      const w = yield* world;
      const commit = yield* w.build();
      const other = yield* w.job();
      expect(yield* w.take(other, yield* w.brief(yield* w.file()))).toMatchObject({ _tag: "held" });
      const send = w.ask(w.writing, other.step.id, other.owner.id, [
        { tree: yield* w.treeOf(commit), message: "work" },
      ]);
      yield* send.accepted;
      yield* send.asked;
      yield* send.settled(commit);
      yield* send.pushed(w.change().number, commit);
      expect(yield* answered(w, "r1", commit)).toEqual(stuck("unknown"));
      expect(yield* spent(w)).toMatchObject({ paid: 0, asked: 0 });
    }),
  ),
);
it.effect(
  "V10 vector: a request that is not the saved one of its process ends without a word",
  () =>
    local(
      Effect.gen(function* () {
        const w = yield* world;
        const saved = yield* w.build();
        const commit = yield* w.build();
        expect(yield* answered(w, "r1", commit, { saved })).toBeUndefined();
        expect(w.calls).toEqual([]);
        expect(yield* spent(w)).toMatchObject({ paid: 0, asked: 0 });
        expect(yield* answered(w, "r1", commit)).toEqual(approved(commit));
      }),
    ),
);
it.effect("V10 vector: a defect ends no wait: the request goes on once it is over", () =>
  local(
    Effect.gen(function* () {
      const w = yield* world;
      const commit = yield* w.build();
      w.meet("issue", Effect.die("a row that does not read"));
      expect(yield* answered(w, "r1", commit)).toEqual(approved(commit));
      expect(w.paid).toEqual([commit]);
    }),
  ),
);
