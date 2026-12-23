// V5 and V6 where the authors are found: who wrote a change, by the files of its commits and never by what a push says of itself.
import { NodeCrypto } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { TooMany } from "@kalfa/git/Repository";
import { StorageFailed } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Cause, Effect, Exit, Redacted, Schema } from "effect";

import { type Agent, world } from "./Authors.test-support.ts";
import { authorsOf } from "./Authors.ts";
import { repository } from "./Changes.test-support.ts";
import { project } from "./Tracker.test-support.ts";

const ticket = 7;
const branch = "work/7";
const elsewhere = "local/other";
/** Three agents. Two of them share a name, and the drawing gives each one a second name. */
const agents = [
  ["forge", "smith"],
  ["scout", "forge"],
  ["forge", "scout"],
] as const;
const agentOf = (n: number, name: number): Agent => ({ id: "agent-" + n, name: agents[n]![name]! });
const texts = ["a", "b", "c"] as const;
const Text = Schema.Literals(texts);
const Which = Schema.Literals([0, 1, 2]);
const OneOfTwo = Schema.Literals([0, 1]);

const drawn = {
  /** The change's commits, oldest first. Few texts, so two commits often hold the same files. */
  commits: Schema.Array(
    Schema.Struct({
      text: Text,
      /** How it got there: a push of ours with or without its own row, one of another repository, or somebody else's hands. */
      by: Schema.Literals(["settled", "settled", "sent", "another repository", "outside"]),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
  /** Every builder's edit of the project, whatever became of it. */
  edits: Schema.Array(
    Schema.Struct({
      agent: Which,
      name: OneOfTwo,
      ticket: Schema.Literals([ticket, ticket, 8]),
      holds: Schema.Union([
        Schema.NonEmptyArray(Text).check(Schema.isMaxLength(2)),
        Schema.Literals(["stuck", "open", "refused"]),
      ]),
    }),
  ).check(Schema.isMaxLength(5)),
  /** Which edit's job and turn the pushes name, or none of them. */
  named: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
  /** Every commit in one push, or each in its own. */
  together: Schema.Boolean,
};

// Plants: join by the turn that the push names; read only the last commit of a push; drop an edit that was never pushed; take the first edit
// that holds the tree; join by name.
it.effect.prop(
  "V5 authors: everyone whose accepted edit holds the files of a commit, and everyone asked to build for the ticket, whatever a push names",
  drawn,
  ({ commits, edits, named, together }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const treeOf = new Map<string, Effect.Success<ReturnType<typeof w.commit>>["tree"]>();
      for (const text of texts) treeOf.set(text, (yield* w.commit(w.root, text)).tree);
      const made: Effect.Success<ReturnType<typeof w.edit>>[] = [];
      for (const { agent, name, ticket, holds } of edits)
        made.push(
          yield* w.edit(
            agentOf(agent, name),
            ticket,
            w.root,
            typeof holds === "string" ? holds : holds.map((text) => treeOf.get(text)!),
          ),
        );
      const names = made[named] ?? { job: "no job", turn: "no turn" };
      const landed = [];
      let parent = w.root;
      for (const { text, by } of commits) {
        const each = yield* w.commit(parent, text);
        parent = each.commit;
        landed.push({ ...each, by });
      }
      for (const [at, how] of [
        [repository, ["settled", "sent"]],
        [elsewhere, ["another repository"]],
      ] as const) {
        const mine = landed
          .filter(({ by }) => how.some((each) => each === by))
          .map(({ tree, commit, by }) => ({ tree, commit: by === "sent" ? undefined : commit }));
        const pushes = together ? [mine] : mine.map((each) => [each]);
        for (const push of pushes) yield* w.push({ branch, repository: at, ...names }, push);
      }

      // By hand: the texts stand for the files, and nothing here looks at a tree, a job or a turn.
      const held = (text: string) =>
        edits.filter(
          ({ holds }) => typeof holds !== "string" && holds.some((each) => each === text),
        );
      const ours = ({ text, by }: (typeof commits)[number]) =>
        by === "settled" ||
        commits.some(
          (other) => other.text === text && (other.by === "settled" || other.by === "sent"),
        );
      const strangers = commits.filter(({ text }) => held(text).length === 0);
      const wrote = [
        ...commits.flatMap(({ text }) => held(text)),
        ...edits.filter((each) => each.ticket === ticket && each.holds !== "refused"),
      ].map(({ agent }) => "agent-" + agent);

      const found = yield* authorsOf(w, {
        project,
        repository,
        branch,
        ticket,
        commit: parent,
        target: w.root,
      });
      expect(found).toEqual(
        strangers.some(ours)
          ? { _tag: "unknown" }
          : { _tag: "known", agents: new Set(wrote), outside: strangers.length },
      );
    }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 150, full: 3000 }) } },
);

const down = new StorageFailed({ cause: Redacted.make("private") });
// Plants: give an empty set when a read fails; call a push without an answer over; take an accepted edit without its asked row for none.
it.effect.prop(
  "V6 authors: whatever is missing or does not answer, nobody hears that a change has no author",
  {
    missing: Schema.Literals([
      "an edit that does not read",
      "an accepted edit without its request",
      "a push that does not read",
      "a landed commit without its push",
      "a push on its way",
      "the edit",
      "git",
      "too many commits",
      "the ledger",
    ]),
    /** Whether the change's other commits have an author. */
    known: Schema.Boolean,
    /** Where in the change the commit without one stands. */
    first: Schema.Boolean,
  },
  ({ missing, known, first }) =>
    Effect.gen(function* () {
      const w = yield* world;
      const one = yield* w.commit(w.root, "a");
      const two = yield* w.commit(one.commit, "b");
      const [bare, other] = first ? [one, two] : [two, one];
      const forge = agentOf(0, 0);
      const names = yield* w.edit(forge, 8, w.root, known ? [other.tree] : "stuck");
      const at = { branch, repository, ...names };
      if (known) yield* w.push(at, [other]);
      if (missing !== "the edit") yield* w.edit(forge, 8, w.root, [bare.tree]);
      if (missing === "an edit that does not read")
        yield* w.append("edits/" + project, "odd", "asked", { _tag: "asked", request: "odd" });
      if (missing === "an accepted edit without its request")
        yield* w.append("edits/" + project, "odd", "accepted", {
          _tag: "accepted",
          request: "odd",
          edit: {
            ...names,
            request: "odd",
            parent: w.root,
            commits: [{ commit: one.commit, tree: bare.tree }],
            tree: bare.tree,
          },
        });
      if (missing === "a push that does not read")
        yield* w.append("os/branch-outcomes", "odd", "asked", { _tag: "asked", request: "odd" });
      if (missing === "a landed commit without its push")
        yield* w.append("os/branch-outcomes", "odd", "settled", {
          _tag: "settled",
          project,
          repository,
          branch,
          name: "pusher",
          id: "00000000-0000-4000-b000-000000000099",
          request: "odd",
          step: 1,
          commit: bare.commit,
          recovered: false,
        });
      yield* w.push({ ...at, answered: missing !== "a push on its way" }, [bare]);
      const reads = {
        ledger:
          missing === "the ledger"
            ? { ...w.ledger, transaction: () => Effect.fail(down) }
            : w.ledger,
        git: {
          ...w.git,
          ...(missing === "git" ? { walk: () => Effect.fail(new Error("git") as never) } : {}),
          ...(missing === "too many commits"
            ? { walk: () => Effect.fail(new TooMany({ limit: "commits", most: 1 })) }
            : {}),
        },
      };
      const found = yield* Effect.exit(
        authorsOf(reads, {
          project,
          repository,
          branch,
          ticket,
          commit: two.commit,
          target: w.root,
        }),
      );
      const says = {
        "a push on its way": "waiting",
        "the edit": "unknown",
        "too many commits": "large",
      };
      const answer = Object.entries(says).find(([what]) => what === missing)?.[1];
      if (answer) expect(found).toEqual(Exit.succeed({ _tag: answer }));
      else {
        expect(Exit.isFailure(found)).toBe(true);
        // A failure is looked at again. A defect would not say so.
        expect(Exit.isFailure(found) && !Cause.hasDies(found.cause)).toBe(true);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
  { arbitrary: { seed: 3842, runs: runsFor({ fast: 80, full: 400 }) } },
);

it.effect("V6 vector: a push on its way to another branch holds nothing up", () =>
  Effect.gen(function* () {
    const w = yield* world;
    const made = yield* w.commit(w.root, "a");
    const names = yield* w.edit(agentOf(0, 0), ticket, w.root, [made.tree]);
    yield* w.push({ branch, repository, ...names }, [made]);
    yield* w.push({ branch: "work/8", repository, ...names, answered: false }, [made]);
    const about = { project, repository, branch, ticket, commit: made.commit, target: w.root };
    expect(yield* authorsOf(w, about)).toEqual({
      _tag: "known",
      agents: new Set(["agent-0"]),
      outside: 0,
    });
    // What the target already has is no part of the change.
    expect(yield* authorsOf(w, { ...about, target: made.commit })).toMatchObject({ outside: 0 });
  }).pipe(Effect.scoped, Effect.provide(NodeCrypto.layer)),
);
