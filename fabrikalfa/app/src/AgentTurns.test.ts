import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { TreeId } from "@kalfa/git/Tree";
import { EntryId, Revision } from "@kalfa/ledger";
import { TurnRefused } from "@kalfa/os";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Deferred, Effect, Exit, Fiber, Result, Schema } from "effect";

import { agentTurns, turnFor, turnHosts } from "./AgentTurns.ts";
import { editRows } from "./Authors.test-support.ts";
import { versionOf } from "./RoleBriefs.test-support.ts";
import { plan, project, request } from "./Tracker.test-support.ts";
import { member } from "./Work.test-support.ts";
import { empty, fact, operations, setup, startJob } from "./Work.test-support.ts";

// Plant (A9 of ticket 4442): answer with a version of the host's own.
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } };

it.effect.prop(
  "AT1 a turn is for the holder and version its ticket was reserved under, and for the words it accepted",
  { order: Schema.Boolean, pid: Process.Pid, budget: Schema.Finite, words: Schema.String },
  ({ order, pid, budget, words }) =>
    Effect.gen(function* () {
      const env = yield* setup(order);
      const { db, origin, before } = env;
      const op = operations(env, db);
      const hosts = turnHosts(db.host, budget);
      const roleBrief = versionOf(words);
      const job = yield* startJob(db, origin, 20);
      const next = yield* startJob(db, origin, 30, "build");
      const look = (reserved = { work: "land", version: 1 }, brief = before, more = {}) => {
        // Only these fields are read. The rest of the request is the OS's own business.
        const asked = {
          project: origin.project,
          computer: origin.computer,
          ...turnFor(brief, reserved, roleBrief),
          ...more,
        } as unknown as Parameters<typeof hosts.current>[1];
        return db.ledger
          .transaction((tx) => ({ found: hosts.current(tx, asked) }))
          .pipe(Effect.flatMap(({ found }) => Effect.fromResult(found)));
      };
      // A9: the answer names the brief the turn was asked with. No part here can see the files of today's build.
      const about = JSON.stringify({ ticket: 1, revision: before.revision, roleBrief });
      expect(yield* look()).toMatchObject({ reservation: null, same: true, about });
      yield* op.take("one", job, before);
      const held = { holder: job.owner.id, version: 1 };
      expect(yield* look()).toMatchObject({ reservation: held, same: true });
      expect(yield* look({ work: "translate", version: 1 })).toMatchObject({ reservation: null });
      // An assignment is a new revision of the ticket, and changes none of its words.
      yield* op.edit("assign", { _tag: "assign", ticket: 1, expected: empty, assignee: member });
      const assigned = yield* env.read();
      expect(assigned.revision).toBeGreaterThan(before.revision);
      expect(yield* look()).toMatchObject({
        same: true,
        about: JSON.stringify({ ticket: 1, revision: assigned.revision, roleBrief }),
      });
      yield* fact(
        db.ledger,
        { ...job.owner, pid },
        { _tag: "exited", pid: job.owner.pid, reason: { _tag: "killed" } },
      );
      expect(yield* look()).toMatchObject({ reservation: null });
      yield* op.take("two", next, assigned);
      expect(yield* look()).toMatchObject({ reservation: { holder: next.owner.id, version: 2 } });
      expect(yield* look(undefined, { ...before, revision: 99 })).toMatchObject({ same: false });
      expect(yield* look(undefined, { ...before, ticket: 9 })).toMatchObject({
        same: false,
        about: "no ticket",
      });
      // Work on one ticket never goes by the brief of another.
      const other = turnFor({ ...before, ticket: 2 }, { work: "land", version: 1 }, roleBrief);
      expect(yield* look(undefined, before, { about: other.about })).toMatchObject({ same: false });
    }),
  depth,
);

const tree = TreeId.make("d".repeat(40));
const commit = CommitId.make("c".repeat(40));
/** Whom the project asked to build, and for which ticket. */
const Built = [
  "nobody",
  "another agent",
  "this agent for another ticket",
  "this agent",
  "this agent under another name",
  "this agent, no end",
  "this agent, stuck",
  "a row that does not read",
] as const;
/** What can change between the asking and the yes, each alone and with each other. */
const meanwhile =
  /** Null is a turn that names no commit: a plan's or an edit's, also one that was saved before a turn could name one. */
  [commit, null].flatMap((commit) =>
    /** A person takes the ticket, which changes no word, or a criterion is added. */
    (["same", "assigned", "added"] as const).flatMap((words) =>
      (["same", "another", "part", "correction"] as const).map((planned) => ({
        commit,
        words,
        planned,
      })),
    ),
  );
// Plants: leave the plan out; compare its parts alone; leave the builders out; count a builder of any ticket; find a builder by its name;
// count only accepted edits; hold a turn without a commit to the same; take a failed read for nobody.
it.effect.each(Built.flatMap((built) => [true, false].map((earlier) => ({ built, earlier }))))(
  "V18 a review gets a yes only while its verdict could count: the same words, the same plan, and an agent that was not asked to build this ticket: %o",
  ({ built, earlier }) =>
    Effect.forEach(
      meanwhile,
      Effect.fnUntraced(function* ({ commit, words, planned }) {
        const env = yield* setup(true);
        const { db, api, origin } = env;
        const op = operations(env, db);
        const hosts = turnHosts(db.host, 1);
        yield* api.record(request("plan"), 1, env.before.revision, plan(""));
        const reviewer = { id: "scout", name: "scout" };
        const edits = editRows((stream, id, type, body) =>
          db.ledger.append(stream, EntryId.make(id), { type, body: body as Schema.JsonObject }),
        );
        const build = Effect.gen(function* () {
          if (built === "nobody") return;
          if (built === "a row that does not read")
            return yield* db.ledger.append("edits/" + project, EntryId.make("odd"), {
              type: "asked",
              body: { _tag: "asked" },
            });
          const who =
            built === "another agent"
              ? // A name says nothing about who it is.
                { id: "forge", name: "scout" }
              : built === "this agent under another name"
                ? { id: "scout", name: "old-scout" }
                : reviewer;
          const end = built.endsWith("no end")
            ? "open"
            : built.endsWith("stuck")
              ? "stuck"
              : [tree];
          yield* edits(who, built.endsWith("another ticket") ? 2 : 1, "0".repeat(40), end);
        });
        if (earlier) yield* build;
        const read = yield* env.read();
        const asked = {
          project: origin.project,
          computer: origin.computer,
          agent: { _tag: "agent", ...reviewer, actsFor: "owner" },
          ...turnFor(commit ? { ...read, commit } : read, { work: "land", version: 1 }, reviewed),
        } as unknown as Parameters<typeof hosts.current>[1];
        expect(JSON.parse(asked.about)).toEqual({
          ticket: 1,
          revision: read.revision,
          roleBrief: reviewed,
          ...(commit ? { commit } : {}),
        });
        if (!earlier) yield* build;
        if (words === "assigned")
          yield* op.edit("assign", {
            _tag: "assign",
            ticket: 1,
            expected: empty,
            assignee: member,
          });
        if (words === "added")
          yield* db.host
            .editCriterion(api.binding(request("add")), {
              _tag: "add",
              ticket: 1,
              expected: (yield* env.read()).revision,
              words: "One thing more",
            } as never)
            .pipe(Effect.provide(api.live));
        if (planned !== "same") {
          const now = yield* env.read();
          const base = plan("");
          const next = {
            another: plan(", changed"),
            part: { ...base, parts: [base.parts[0]] as const },
            correction: { ...base, corrections: [...base.corrections, { text: "And this" }] },
          }[planned];
          expect(yield* api.record(request("next"), 1, now.revision, next)).toMatchObject({
            _tag: "recorded",
          });
        }
        const today = yield* env.read();
        const { found } = yield* db.ledger.transaction((tx) => ({
          found: hosts.current(tx, asked),
        }));
        if (commit && built === "a row that does not read") {
          // Nobody can say who built it, so nobody says yes.
          expect(Result.isSuccess(found) && found.success.same).toBe(false);
          return;
        }
        const isWorded = words !== "added";
        const isBuilder = built.startsWith("this agent") && !built.endsWith("another ticket");
        const now = yield* Effect.fromResult(found);
        expect(now.same, [commit, words, planned].join(" ")).toBe(
          isWorded && (!commit || (planned === "same" && !isBuilder)),
        );
        // What it is saved to be about now. The commit of a turn never changes.
        expect(JSON.parse(now.about)).toEqual({
          ticket: 1,
          revision: today.revision,
          roleBrief: reviewed,
          ...(commit ? { commit } : {}),
        });
      }),
      { discard: true },
    ),
);

/** The version of what the reviewer in these laws is told to do. */
const reviewed = versionOf("You review.");
it("vector: a turn that names no commit is saved as it always was", () => {
  const asked = turnFor({ ticket: 7, revision: 3 }, { work: "land", version: 2 }, reviewed);
  expect(asked).toEqual({
    work: '{"ticket":7,"kind":"land"}',
    reservation: 2,
    about: `{"ticket":7,"revision":3,"roleBrief":"${reviewed}"}`,
  });
});

const uuid = "00000000-0000-4000-8000-000000000000";
const after = {
  pauses: Revision.make(1),
  turns: Revision.make(2),
  budgets: Revision.make(3),
};
// Plants: leave the wait out of one of the three; pass a refusal on as it is.
it.effect.each(
  (["admit", "changed", "record"] as const).flatMap((call) =>
    [true, false].flatMap((opens) => [true, false].map((fails) => ({ call, opens, fails }))),
  ),
)(
  "W1 the project's side of a worker answers no question before the project is open, and none when it never opens: %o",
  ({ call, opens, fails }) =>
    Effect.gen(function* () {
      const opened = yield* Deferred.make<void>();
      const asked: unknown[] = [];
      const answer = <A>(input: unknown, value: A) =>
        Effect.suspend(() => {
          asked.push(input);
          return fails ? Effect.fail(new TurnRefused({ reason: "ended" })) : Effect.succeed(value);
        });
      const project = agentTurns(
        {
          opened: Deferred.await(opened),
          turns: {
            own: {
              admit: (ask) => answer(ask, { _tag: "yes" } as const),
              changed: (row) => Effect.sync(() => void asked.push(row)),
              record: (report) => answer(report, undefined),
            },
          },
        },
        ({ reason }) => "again: " + reason,
      );
      const input = { reference: uuid };
      const run: Effect.Effect<unknown, string> =
        call === "changed" ? project.changed(after) : project[call](input);
      const waiting = yield* Effect.forkChild(run);
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
      expect([waiting.pollUnsafe(), asked]).toEqual([undefined, []]);
      yield* opens ? Deferred.succeed(opened, undefined) : Deferred.interrupt(opened);
      const said = yield* Fiber.await(waiting);
      if (!opens) {
        expect(said).toMatchObject({
          _tag: "Failure",
          cause: { reasons: [{ _tag: "Interrupt" }] },
        });
        expect(asked).toEqual([]);
        return;
      }
      expect(asked).toEqual([call === "changed" ? after : input]);
      if (call !== "changed" && fails) expect(said).toEqual(Exit.fail("again: ended"));
      else expect(said).toEqual(Exit.succeed(call === "admit" ? { _tag: "yes" } : undefined));
    }),
);
