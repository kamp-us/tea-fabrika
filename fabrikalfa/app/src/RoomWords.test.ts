// W6: the ticket programs know each reason this app gives them. The reasons come from the real ticket, assignment and reservation services, and
// the words are written by hand, so a reason renamed on one side alone fails here.
import { expect, it } from "@effect/vitest";
import * as assign from "@kalfa/fabrika/tickets/assign_ticket";
import * as drop from "@kalfa/fabrika/tickets/drop_criterion";
import * as file from "@kalfa/fabrika/tickets/file_ticket";
import * as read from "@kalfa/fabrika/tickets/read_ticket";
import * as record from "@kalfa/fabrika/tickets/record_evidence";
import * as reopen from "@kalfa/fabrika/tickets/reopen_criterion";
import * as unassign from "@kalfa/fabrika/tickets/unassign_ticket";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Schema } from "effect";

import { connectCriteria, first, proof, verified } from "./Criteria.test-support.ts";
import { help, request } from "./Tracker.test-support.ts";
import { empty, member, operations, setup, startJob } from "./Work.test-support.ts";

const Named = Schema.Struct({ _tag: Schema.String });
/** The row a person reads for one answer of a service, which the program emits as the event of that name. */
const row = (declaration: Program.Declaration, answer: typeof Named.Type) => {
  const { _tag: name, ...data } = answer;
  const words = Program.wordsFrom(declaration, {
    name,
    data: Schema.decodeUnknownSync(Schema.Json)(data),
  });
  return typeof words === "string" ? words : words.text;
};

// Plant: rename one reason in the app.
it.effect.prop(
  "W6 every reason the app gives a ticket program has a sentence of its own",
  { text: Schema.String },
  ({ text }) =>
    Effect.gen(function* () {
      const env = yield* setup(false);
      const { api, db, origin, before } = env;
      const { edit, take, prepare } = operations(env, db);
      const landing = Effect.fnUntraced(function* (...args: Parameters<typeof prepare>) {
        const { assigning, input } = yield* prepare(...args);
        const answer = yield* assigning.call(input);
        if (!assign.assign.answer.guards.landing(answer)) return yield* Effect.die(answer);
        return answer.answer;
      });
      const files = (words: string) =>
        api
          .fileTicket(request("twice"), { ...help, body: words })
          .pipe(Effect.map((answer) => row(file.declaration, answer)));
      expect(yield* files(text)).toBe("filed ticket 2");
      expect(yield* files(text + "!")).toBe(
        "failed to file the ticket: the request changed after it was sent",
      );

      const [missing] = yield* api.runRead(9);
      expect(row(read.declaration, missing!.answer!)).toBe(
        "failed to find the ticket: no such ticket, or this person cannot read it",
      );

      const clear = { _tag: "unassign", ticket: 1, expected: empty } as const;
      const clears = (local: string, change: Parameters<typeof edit>[1]) =>
        edit(local, change).pipe(Effect.map((answer) => row(unassign.declaration, answer)));
      expect(yield* clears("clear", clear)).toBe("ticket 1 has no assignee now");
      expect(yield* clears("clear", { ...clear, ticket: 2 })).toBe(
        "failed to take the assignee off the ticket: the request changed after it was sent",
      );
      expect(yield* clears("nobody", { ...clear, ticket: 9 })).toBe(
        "failed to take the assignee off the ticket: no such ticket, or this person cannot read it",
      );

      const criteria = connectCriteria(env, db);
      const evidence = proof(first, "change" + text);
      const good = verified(evidence, help.criteria[0]!);
      const stale = { ...first, opening: 2 };
      const meets = (...args: Parameters<typeof criteria.meet>) =>
        criteria.meet(...args).pipe(Effect.map((answer) => row(record.declaration, answer)));
      expect(yield* meets("wrong", first, evidence, verified(evidence, "other words"))).toBe(
        "failed to record the evidence: the evidence does not fit this criterion",
      );
      expect(yield* meets("stale", stale, { ...evidence, opening: 2 }, good)).toBe(
        "failed to record the evidence: the ticket or its criterion changed",
      );
      expect(yield* meets("met", first, evidence, good)).toBe(
        "recorded the evidence. Ticket 1 has no open criterion left",
      );
      expect(yield* meets("met", first, proof(first, "other"), good)).toBe(
        "failed to record the evidence: the request changed after it was sent",
      );
      const reopens = (...args: Parameters<typeof criteria.reopen>) =>
        criteria.reopen(...args).pipe(Effect.map((answer) => row(reopen.declaration, answer)));
      expect(yield* reopens("late", stale)).toBe(
        "failed to reopen the criterion: the ticket or its criterion changed",
      );
      expect(yield* reopens("again", first)).toBe("reopened a criterion of ticket 1");
      expect(yield* reopens("again", first, "another reason")).toBe(
        "failed to reopen the criterion: the request changed after it was sent",
      );
      const drops = (...args: Parameters<typeof criteria.drop>) =>
        criteria.drop(...args).pipe(Effect.map((answer) => row(drop.declaration, answer)));
      expect(yield* drops("gone", first)).toBe(
        "failed to drop the criterion: the ticket or its criterion changed",
      );
      expect(yield* drops("drop", stale)).toBe(
        "dropped the criterion. Ticket 1 has no open criterion left",
      );
      expect(yield* drops("drop", stale, "another reason")).toBe(
        "failed to drop the criterion: the request changed after it was sent",
      );

      const nowhere = { ...first, ticket: 9 };
      expect(yield* meets("nobody", nowhere, { ...evidence, ticket: 9 }, good)).toBe(
        "failed to record the evidence: no such ticket, or this person cannot read it",
      );
      expect(yield* reopens("nobody", nowhere)).toBe(
        "failed to reopen the criterion: no such ticket, or this person cannot read it",
      );
      expect(yield* drops("nobody", nowhere)).toBe(
        "failed to drop the criterion: no such ticket, or this person cannot read it",
      );

      const job = yield* startJob(db, origin, 20);
      const lands = (local: string, brief: typeof before) =>
        landing(local, { _tag: "if_empty", brief }, job).pipe(
          Effect.map((answer) => row(assign.declaration, answer)),
        );
      expect(yield* lands("wrong", { ...before, title: "wrong" + text })).toBe(
        "failed to assign the ticket: the ticket's details do not match its record",
      );
      expect(yield* lands("nobody", { ...before, ticket: 9 })).toBe(
        "failed to assign the ticket: no such ticket, or this person cannot read it",
      );
      // Someone had it and gave it back, so the field is empty again under another version.
      const expected = { assignmentVersion: 2, assignee: member };
      yield* edit("member", { _tag: "assign", ticket: 1, expected: empty, assignee: member });
      yield* edit("back", { _tag: "unassign", ticket: 1, expected });
      expect(yield* lands("late", before)).toBe(
        "failed to assign the ticket: someone else changed the assignee",
      );
      const now = yield* env.read();
      expect(yield* lands("start", now)).toBe("assigned ticket 1");
      expect(yield* lands("start", before)).toBe(
        "failed to assign the ticket: the request changed after it was sent",
      );

      const other = yield* startJob(db, origin, 30, "build");
      const takes = (...args: Parameters<typeof take>) =>
        take(...args).pipe(Effect.map((answer) => row(reserve.declaration, answer)));
      expect(yield* takes("a", job, now)).toBe("reserved the work on ticket 1");
      expect(yield* takes("b", other, now)).toBe(
        "failed to reserve the work: another job already has this work",
      );

      env.deny("read");
      expect(yield* clears("refused", clear)).toBe(
        "failed to take the assignee off the ticket: the request was refused",
      );
      // An assignment that is refused ends its program, so the room gets no row of it.
      const { assigning, input } = yield* prepare("refused", { _tag: "if_empty", brief: now }, job);
      expect(yield* assigning.call(input)).toEqual({ _tag: "failed", reason: "denied" });
      expect(yield* takes("c", job, now)).toBe(
        "failed to reserve the work: the request was refused",
      );
    }),
  { arbitrary: { runs: runsFor({ fast: 3, full: 12 }) } },
);
