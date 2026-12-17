// Throwaway. Run node reservation.mjs here. A flow wants one active landing for ticket 7.
// Both simulated callers have permission. The Ledger is real and in memory. No agents or providers run.
// The stream layout is only for this experiment. The last write deliberately demonstrates an unsafe release.
import { strict as assert } from "node:assert";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Effect, Stream } from "effect";

for (const reversed of [false, true]) {
  await Effect.runPromise(
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      const work = "project/ticket/7/land";
      const other = "project/ticket/7/translate";
      const append = (key, id, type, run, revision) =>
        ledger
          .append(key, EntryId.make(id), { type, body: { run } }, { expectedRevision: Revision.make(revision) })
          .pipe(Effect.catchTag("RevisionConflict", () => Effect.succeed({ _tag: "RevisionConflict" })));
      const history = (key) => Stream.runCollect(ledger.read(key, Revision.make(0)));
      const owner = Effect.fnUntraced(function* (key) {
        const entries = Array.from(yield* history(key));
        return entries.at(-1)?.type === "Held" ? entries.at(-1).body.run : null;
      });
      const names = reversed ? ["k42", "k41"] : ["k41", "k42"];
      const reserve = (run) => append(work, "start-" + run, "Held", run, 0);
      const attempts = yield* Effect.all(names.map(reserve), { concurrency: "unbounded" });
      assert.equal(attempts.filter((r) => r._tag === "Placed").length, 1);
      const winner = yield* owner(work);
      assert.ok(names.includes(winner));
      const retry = yield* reserve(winner);
      assert.equal(retry.revision, 1);
      const otherStart = yield* append(other, "start-k43", "Held", "k43", 0);
      assert.equal(otherStart._tag, "Placed");
      console.log(
        "Starts",
        names,
        attempts.map((x) => x._tag),
        "retained",
        winner,
        "retry",
        retry._tag,
        "translate",
        yield* owner(other),
      );
      yield* append(work, "end-" + winner, "Released", winner, 1);
      yield* append(work, "start-k44", "Held", "k44", 2);
      const lateExact = yield* append(work, "end-" + winner, "Released", winner, 1);
      const lateFresh = yield* append(work, "late-" + winner, "Released", winner, 1);
      assert.equal(lateExact.revision, 2);
      assert.equal(lateFresh._tag, "RevisionConflict");
      assert.equal(yield* owner(work), "k44");
      const oldRetry = yield* reserve(winner);
      assert.equal(oldRetry.revision, 1);
      console.log(
        "Later start",
        yield* owner(work),
        "original release retried",
        lateExact._tag,
        lateExact.revision,
        "new release, old revision",
        lateFresh._tag,
        "old acquire replayed",
        oldRetry._tag,
        oldRetry.revision,
      );
      const guard = Effect.fnUntraced(function* (oldRun) {
        const entries = Array.from(yield* history(work));
        const last = entries.at(-1);
        if (last.type !== "Held" || last.body.run !== oldRun) return "WrongRun";
        return (yield* append(work, "guarded-" + oldRun, "Released", oldRun, last.revision))._tag;
      });
      assert.equal(yield* guard(winner), "WrongRun");
      assert.equal(yield* owner(work), "k44");
      // Broken control. A fresh write against the latest revision passes even though the old flow no longer owns the work.
      const wrong = yield* append(work, "unsafe-" + winner, "Released", winner, 3);
      console.log(
        "Current owner check returned WrongRun. With that check skipped, the newest revision gave",
        wrong._tag,
        "owner",
        yield* owner(work),
      );
      assert.equal(yield* owner(work), null);
    }).pipe(Effect.provide(Memory.layer())),
  );
}
