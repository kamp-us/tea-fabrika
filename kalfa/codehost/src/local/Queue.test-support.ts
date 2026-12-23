// What the queue laws share: a change to CI on a local host, open, reviewed and with its checks passed, under a rule that covers it; the
// things that can happen to it after; and readers of the queue as a program and as a test see it.
import { type CommitId, CommitId as CommitIdSchema } from "@kalfa/git/CommitId";
import type * as Ref from "@kalfa/git/Ref";
import { Path } from "@kalfa/git/Tree";
import { Arbitrary, Effect, Option, Result, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import * as ChangeRequests from "../ChangeRequests.ts";
import * as Check from "../Check.ts";
import { accountId, between } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import { HostAccount } from "../HostAccount.ts";
import * as HostCommit from "../HostCommit.ts";
import type { Ask } from "../internal/write.ts";
import { Read } from "../Read.ts";
import type { Missing, Need, RefRule, Terms } from "../RefRule.ts";
import * as Review from "../Review.ts";
import { Write } from "../Write.ts";
import { changeScene, changeWorld, type ChangeWorld } from "./Change.test-support.ts";
import * as Local from "./index.ts";
import {
  branchAt,
  commitIn,
  type Host,
  newRequest,
  pointBranch,
  World,
} from "./LocalHost.test-support.ts";

export const CI = [".github/**"] as const;

/** A drawn change to CI: how many approvals its rule asks, how many checks, whether every path needs a yes too, and where things happen. */
export const queueScene = Arbitrary.all({
  change: changeScene,
  approvals: between(1, 2),
  checks: between(1, 3),
  wide: Arbitrary.schema(Schema.Boolean),
  at: between(0, 1_000),
});

type QueueScene = typeof queueScene extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What a scene is made of, all known before any host is built. */
export const queueWorld = (drawn: QueueScene) => {
  const world = changeWorld(drawn.change);
  const id = world.reviewer.id;
  const person = (offset: number) =>
    new HostAccount({ id: accountId(id + offset), name: `person ${offset}`, kind: "person" });
  const [ada, bo] = [person(0), person(1)];
  const robot = new HostAccount({ id: accountId(id + 2), name: "robot", kind: "bot" });
  const checks = ["ci", "lint", "types"]
    .slice(0, drawn.checks)
    .map((each) => Check.CheckName.make(each));
  const ciNeed: Need = {
    paths: CI,
    approvals: drawn.approvals,
    from: [ada.id, bo.id, robot.id],
    person: true,
  };
  const wide: Need = { paths: ["**"], approvals: 1, from: "any", person: false };
  const rule: RefRule = { checks, needs: drawn.wide ? [ciNeed, wide] : [ciNeed] };

  return {
    world,
    ada,
    bo,
    robot,
    /** The persons whose yes the rule needs: as many as it asks. */
    yeses: [ada, bo].slice(0, drawn.approvals),
    rule,
    terms: { rule, ci: CI } satisfies Terms,
    /** A rule that asks nothing. */
    loose: { checks: [], needs: [] } satisfies RefRule,
    /** The same rule with one more check, which nothing has posted. */
    tight: { ...rule, checks: [...checks, Check.CheckName.make("extra")] } satisfies RefRule,
  };
};

type QueueWorld = ReturnType<typeof queueWorld>;

export const filePath = (text: string): Path => Schema.decodeUnknownSync(Path)(text);
export const bytes = (text: string) => new TextEncoder().encode(text);

/** One host commit, which must land. */
export const commitOn = (
  world: ChangeWorld,
  on: HostCommit.OnBranch | HostCommit.NewBranch,
  changes: HostCommit.HostCommit["changes"],
) =>
  CodeHost.CommitWriter.use((writer) =>
    writer.write(
      Write.commit(
        new HostCommit.HostCommit({
          repository: world.repository,
          on,
          changes,
          message: "change\n",
        }),
      ),
    ),
  ).pipe(Effect.orDie);

export const openOn = (world: ChangeWorld, source: Ref.BranchName, draft = false) =>
  ChangeRequests.open(
    world.repository,
    new ChangeRequest.OpenAsk({
      source: { repository: world.repository, name: source },
      target: world.target,
      title: world.title,
      description: world.description,
      draft,
    }),
  ).pipe(Effect.orDie);

export const setRule = (world: ChangeWorld, rule: RefRule) =>
  Local.RefRules.use((rules) => rules.set(world.repository, world.target, rule)).pipe(Effect.orDie);

export const post = (
  world: ChangeWorld,
  commit: CommitId,
  name: Check.CheckName,
  state: Check.CheckState,
) => Check.postCheck(world.repository, commit, { name, state }).pipe(Effect.orDie, Effect.asVoid);

const answers =
  (make: typeof Review.Approve | typeof Review.AskForChanges) =>
  (id: ChangeRequest.ChangeRequestId, reviewer: HostAccount, commit: CommitId) =>
    Local.Reviews.use((reviews) =>
      reviews.add(id, new make({ reviewer, commit }), newRequest()),
    ).pipe(Effect.orDie);

/** One more yes, or one more ask for changes, each under a request of its own. */
export const approve = answers(Review.Approve);
export const askForChanges = answers(Review.AskForChanges);

export const dismiss = (id: ChangeRequest.ChangeRequestId, reviewer: HostAccount) =>
  Local.Reviews.use((reviews) => reviews.dismiss(id, reviewer.id)).pipe(Effect.orDie);

/** Opens the scene's change, c1 on the target's own commit, with one CI file and one other, allowed by the rule it sets. */
export const allowed = Effect.fnUntraced(function* (scene: QueueWorld) {
  const { world, rule, yeses, robot } = scene;
  yield* setRule(world, rule);
  const c1 = yield* commitOn(
    world,
    new HostCommit.NewBranch({ branch: world.source, parent: world.base }),
    new Map([
      [filePath(".github/workflows/check.yaml"), bytes("on: push\n")],
      [filePath("notes/one.md"), bytes("one\n")],
    ]),
  );
  // The commit a person will push: made on c1, on a branch of its own.
  const c2 = yield* commitOn(
    world,
    new HostCommit.NewBranch({ branch: world.second, parent: c1 }),
    new Map([[filePath("notes/two.md"), bytes("two\n")]]),
  );
  const { id } = yield* openOn(world, world.source);

  for (const name of rule.checks) {
    yield* post(world, c1, name, "Passed");
    yield* post(world, c2, name, "Passed");
  }

  for (const who of [robot, ...yeses]) {
    yield* approve(id, who, c1);
  }

  // Forget the Git calls the setup made.
  yield* World.use((held) => held.calls);

  return { ...scene, id, c1, c2 };
});

type Allowed = Effect.Success<ReturnType<typeof allowed>>;

/** Asks the host once to queue a change. */
export const queue = (ask: Ask<"queue">) =>
  Effect.result(CodeHost.QueueWriter.use((writer) => writer.write(Write.queue(ask))));

export const askOf = (at: Allowed, request = "ask-1"): Ask<"queue"> => ({
  request,
  change: at.id,
  expected: at.c1,
  terms: at.terms,
});

export const merge = (world: ChangeWorld) =>
  Effect.result(Local.Queue.use((queue) => queue.merge(world.repository)));

export const entry = (id: ChangeRequest.ChangeRequestId) =>
  Local.Queue.use((queue) => queue.read(id)).pipe(Effect.orDie, Effect.map(Option.getOrUndefined));

export const mergedEntry = (id: ChangeRequest.ChangeRequestId) =>
  Local.Queue.use((queue) => queue.merged(id)).pipe(
    Effect.orDie,
    Effect.map(Option.getOrUndefined),
  );

export const change = (id: ChangeRequest.ChangeRequestId) =>
  CodeHost.CodeHost.use((host) => host.get(Read.changeRequest(id))).pipe(
    Effect.orDie,
    Effect.map(Option.getOrThrow),
  );

export const targetAt = (world: ChangeWorld) =>
  Effect.map(branchAt(world.repository, world.target), Option.getOrUndefined);

/** How many entries the host keeps of a change, as its file says. */
export const rowsOf = (id: ChangeRequest.ChangeRequestId) =>
  World.use((held) =>
    Effect.sync(
      () =>
        held.db
          .prepare("SELECT row FROM queue_entries WHERE repository = ? AND number = ?")
          .all(id.repository, id.number).length,
    ),
  );

/** The state of the one entry the host keeps of a change and the merge commit saved with it, as its file says. */
export const onRecord = (id: ChangeRequest.ChangeRequestId) =>
  World.use((held) =>
    Effect.sync(() => {
      const [row] = held.db
        .prepare(
          "SELECT row ->> '$._tag' AS state, row ->> '$.as' AS made FROM queue_entries WHERE repository = ? AND number = ?",
        )
        .all(id.repository, id.number);

      return { state: row?.["state"], made: row?.["made"] };
    }),
  );

/** Asks the host once to take an entry out of its queue. */
export const withdraw = (ask: Ask<"withdraw">) =>
  Effect.result(CodeHost.WithdrawWriter.use((writer) => writer.write(Write.withdraw(ask))));

export const withdrawalOf = (at: Allowed, entry = "ask-1"): Ask<"withdraw"> => ({
  request: `withdraw ${entry}`,
  change: at.id,
  commit: at.c1,
  entry,
});

/** Every entry of a change that was taken out, as the host tells it. */
export const withdrawn = (id: ChangeRequest.ChangeRequestId) =>
  Local.Queue.use((queue) => queue.withdrawn(id)).pipe(Effect.orDie);

/** Whether the host says that a merge of the scene's reviewed commit has begun that landed or can still land. */
export const begun = (at: Allowed) =>
  Local.Queue.use((queue) => queue.begun(at.id, at.c1)).pipe(Effect.orDie);

/** The merges of a commit that the target branch holds, newest first, read off the store. */
export const mergesOf = Effect.fnUntraced(function* (world: ChangeWorld, commit: CommitId) {
  const found: Array<CommitId> = [];
  let at = yield* targetAt(world);

  while (at !== undefined) {
    const { parents } = Option.getOrThrow(yield* commitIn(world.repository, at));

    if (parents[1] === commit) {
      found.push(at);
    }

    at = parents[0];
  }

  return found;
});

/** The merge commits saved with entries that are on their way, each with the target commit its Git move starts from, as the file says. */
export const onTheirWay = World.use((held) =>
  Effect.sync(() =>
    held.db
      .prepare(
        "SELECT row ->> '$.as' AS made, row ->> '$.onto' AS onto FROM queue_entries WHERE row ->> '$._tag' = 'Merging'",
      )
      .all()
      .map((row) => ({
        as: Schema.decodeUnknownSync(CommitIdSchema)(row["made"]),
        onto: Schema.decodeUnknownSync(CommitIdSchema)(row["onto"]),
      })),
  ),
);

/** A person pushes one more commit to the target branch. */
export const pushTarget = Effect.fnUntraced(function* (world: ChangeWorld, name: string) {
  const parent = (yield* targetAt(world)) ?? world.base;

  return yield* commitOn(
    world,
    new HostCommit.OnBranch({ branch: world.target, parent }),
    new Map([[filePath(`pushed/${name}.md`), bytes(`${name}\n`)]]),
  );
});

/** The plain words of an answer: `answered`, or the failure's tag, and what a `NotReady` says is missing. */
export const wordOf = (
  answer: Result.Result<unknown, { readonly _tag: string; readonly missing?: unknown }>,
) =>
  Result.match(answer, {
    onSuccess: () => "answered" as const,
    onFailure: (failure) =>
      failure.missing === undefined
        ? failure._tag
        : { _tag: failure._tag, missing: failure.missing },
  });

export const notReady = (...missing: ReadonlyArray<Missing>) => ({ _tag: "NotReady", missing });

/** The things that can happen to a change its rule allowed. */
export const BREAKS = [
  "dismiss",
  "turn a check red",
  "tighten the rule",
  "loosen the rule and dismiss",
  "push",
] as const;

type Step = (at: Allowed) => Effect.Effect<void, never, Host | World>;

interface Break {
  readonly run: Step;
  /** What the host must then say is missing. */
  readonly missing: Missing;
  readonly undo: Step;
}

const needsPerson: Missing = { _tag: "review", paths: CI, person: true };
const ci = Check.CheckName.make("ci");

export const breaks: Readonly<Record<(typeof BREAKS)[number], Break>> = {
  dismiss: {
    run: (at) => dismiss(at.id, at.ada),
    missing: needsPerson,
    undo: (at) => approve(at.id, at.ada, at.c1),
  },
  "turn a check red": {
    run: (at) => post(at.world, at.c1, ci, "Failed"),
    missing: { _tag: "checks", names: [ci] },
    undo: (at) => post(at.world, at.c1, ci, "Passed"),
  },
  "tighten the rule": {
    run: (at) => setRule(at.world, at.tight),
    missing: { _tag: "checks", names: [Check.CheckName.make("extra")] },
    undo: (at) => setRule(at.world, at.rule),
  },
  "loosen the rule and dismiss": {
    run: (at) => Effect.andThen(setRule(at.world, at.loose), dismiss(at.id, at.ada)),
    missing: needsPerson,
    undo: (at) => Effect.andThen(setRule(at.world, at.rule), approve(at.id, at.ada, at.c1)),
  },
  push: {
    run: (at) => pointBranch(at.world.repository, at.world.source, Option.some(at.c2)),
    missing: { _tag: "commit" },
    undo: (at) => pointBranch(at.world.repository, at.world.source, Option.some(at.c1)),
  },
};

/** Runs `step` as soon as the next `at` Git calls of the host have ended, or just before the last of them; at once when `at` is 0. */
export const after = Effect.fnUntraced(function* (
  at: number,
  step: Effect.Effect<void, never, Host | World>,
  moment: "before" | "after" = "after",
) {
  if (at === 0) {
    return yield* step;
  }

  const held = yield* World;
  const context = yield* Effect.context<Host | World>();
  yield* held.calls;
  yield* held.hook({ cut: Option.some({ at, moment, run: Effect.provideContext(step, context) }) });
});
