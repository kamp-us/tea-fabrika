// Who made the patch set that took a commit's place, by the rows the project saved itself and the app's own reading of its jobs.
import { expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Publications } from "@kalfa/os";
import { Process } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Result, Schema } from "effect";

import { commitOf, repository, scene } from "./Merges.test-support.ts";
import { isWithin } from "./Reservations.ts";
import { project } from "./Tracker.test-support.ts";

const change = 14;
const isProcess = Schema.is(Process.Id);
const moves = [
  "push",
  "push two",
  "push cut short",
  "push with no answer",
  "another job",
  "another job with no answer",
  "a sender outside the job it names",
  "by hand",
  "back by hand",
  "back to the first of two",
] as const;
/** A person puts back a commit that our own push made, whether that push ended well or not. */
const returns = [
  "push",
  "by hand",
  "back by hand",
  "push cut short",
  "by hand",
  "back by hand",
] as const;
const move = Arbitrary.schema(Schema.Literals(moves));

// Plants: compare the commit alone; read the account; take the job at its word; judge while our own request is open; let another job's open
// request hold it up; let any set that holds a settled commit be ours.
it.effect.prop(
  "RP1 property: a patch set is ours exactly when a push of the delivery's own job made that very set, and it is not judged while such a push has no answer",
  {
    drawn: Arbitrary.array(move, { minLength: 1, maxLength: 5 }),
    elsewhere: Arbitrary.schema(Schema.Boolean),
  },
  ({ drawn, elsewhere }) =>
    Effect.gen(function* () {
      const s = yield* scene;
      const [own, other] = [yield* s.job(), yield* s.job()];
      // The `deliver` this is asked for sits two scripts deep in its job, and the push came from another step.
      const deliver = own.deep.id;
      const ours = { job: own.owner.id, issuer: own.owner.id };
      const theirs = { job: other.owner.id, issuer: other.deep.id };
      const pretends = { job: own.owner.id, issuer: other.deep.id };
      const judge = (sets: readonly { patchSet: number; commit: CommitId }[]) =>
        s.db.ledger
          .transaction((tx) =>
            Publications.madeBy(
              tx,
              {
                project,
                repository,
                change: change as Parameters<typeof Publications.pushed>[1]["change"],
                branch: ("work/" + change) as Parameters<typeof Publications.madeBy>[1]["branch"],
                sets,
                commit: sets.at(-1)!.commit,
              },
              (job, issuer) =>
                Result.gen(function* () {
                  if (!isProcess(job)) return false;
                  return (yield* isWithin(tx, job, issuer)) && (yield* isWithin(tx, job, deliver));
                }),
            ),
          )
          .pipe(Effect.flatMap(Effect.fromResult));
      if (elsewhere) yield* s.push(change + 1, commitOf(0xe1), ours, { open: true });

      let made = 0xc1;
      const sets = [{ patchSet: 1, commit: commitOf(made) as CommitId }];
      let first: string | undefined;
      /** Our own request that has no answer yet, with what it will say. */
      let open:
        | { readonly request: string; readonly commit: string; readonly set: number }
        | undefined;
      for (const kind of [...drawn, ...moves, ...returns]) {
        const commit = commitOf(++made);
        const set = sets.length + 1;
        const answer = { _tag: "pushed", change, patchSet: set, commit, account: "bot" };
        const record = (at: string) => {
          if (sets.at(-1)!.commit !== at) sets.push({ patchSet: set, commit: at as CommitId });
        };
        let who: "ours" | "outside" = "outside";
        // One writer has one request open at a time.
        const kindNow = open && kind.startsWith("push") ? "by hand" : kind;
        switch (kindNow) {
          case "push":
            yield* s.push(change, commit, ours, { answer });
            who = "ours";
            break;
          case "push two": {
            first = commitOf(++made);
            yield* s.push(change, commit, ours, { answer, before: [first] });
            who = "ours";
            break;
          }
          case "push cut short":
            // It left its commit, and then somebody moved the branch.
            yield* s.push(change, commit, ours, {
              answer: { _tag: "moved", expected: commit, found: null, head: commit },
            });
            who = "ours";
            break;
          case "push with no answer": {
            const request = yield* s.send(change, ours);
            yield* s.push(change, commit, ours, { open: true, request });
            open = { request, commit, set };
            break;
          }
          case "another job":
            yield* s.push(change, commit, theirs, { answer });
            break;
          case "another job with no answer":
            yield* s.push(change, commit, theirs, { open: true });
            break;
          case "a sender outside the job it names":
            yield* s.push(change, commit, pretends, { answer });
            break;
          case "by hand":
            break;
          case "back by hand":
            record(sets.at(-2)?.commit ?? commit);
            break;
          case "back to the first of two":
            // The host never recorded that one by itself.
            record(first ?? commit);
            first = undefined;
            break;
        }
        if (!kindNow.startsWith("back")) record(commit);
        expect(yield* judge(sets), kindNow).toBe(open ? "unsure" : who);
        if (!open) continue;
        // Its reply was lost, and a later look answers it. By then a person may have pushed over it.
        const over = made % 2 === 0;
        if (over) sets.push({ patchSet: sets.length + 1, commit: commitOf(++made) as CommitId });
        expect(yield* judge(sets), kindNow).toBe("unsure");
        const { request, commit: at, set: patchSet } = open;
        yield* s.push(change, at, ours, {
          request,
          answer: { _tag: "pushed", change, patchSet, commit: at, account: "bot" },
        });
        open = undefined;
        expect(yield* judge(sets), kindNow + ", answered").toBe(over ? "outside" : "ours");
      }
    }).pipe(Effect.scoped),
  { arbitrary: { seed: 3846, runs: runsFor({ fast: 3, full: 15 }) } },
);
