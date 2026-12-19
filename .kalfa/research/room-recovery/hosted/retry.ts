import { writeFileSync } from "node:fs";
it.live(
  "local workerd | an unhandled failure before the guard",
  () =>
    Effect.gen(function* () {
      const ledgerName = fresh("retry");
      const ledger = yield* remote(ledgerName, "observer");
      const place = placeIn(ledgerName, "drop-pre-guard");
      const process = "retry:1";
      const log = (data: unknown) =>
        writeFileSync(join(import.meta.dirname, "retry.json"), JSON.stringify(data, null, 2));
      expect(yield* post(path("start", place), { process, program: "shower" })).toMatchObject({
        body: { _tag: "started" },
      });
      yield* probe(place, { _tag: "put", key: "blocked", value: true });
      yield* probe(place, { _tag: "setAlarm", at: Date.now() + 150 });
      yield* send(ledger, process, "letter-1", { _tag: "add", n: 7 });
      const entries = entriesOf(ledger, "outputs/" + process);
      expect(yield* entriesOf(ledger, "inbox/" + process)).toHaveLength(1);
      const started = Date.now();
      log({ started, observing: true });
      // The six nominal backoffs total 126 seconds. Leave the target alone for 180 seconds for jitter.
      yield* Effect.sleep("180 seconds");
      const before = yield* entries;
      const attempts = yield* probe(place, { _tag: "get", key: "observed" });
      const alarm = yield* probe(place, { _tag: "getAlarm" });
      log({ started, observed: attempts, alarm, before });
      const observed = Schema.decodeUnknownSync(
        Schema.Array(
          Schema.Struct({
            at: Schema.Number,
            retry: Schema.Number,
            isRetry: Schema.Boolean,
          }),
        ),
      )(attempts ?? []);
      if (!observed.some((attempt) => attempt.retry === 6)) {
        const reason = "Inconclusive. No sixth retry was observed in 180 seconds.";
        log({ started, observed, alarm, before, inconclusive: reason });
        return yield* Effect.die(new Error(reason));
      }
      expect(observed.map((attempt) => attempt.retry)).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(observed.map((attempt) => attempt.isRetry)).toEqual([
        false,
        true,
        true,
        true,
        true,
        true,
        true,
      ]);
      expect(before).toHaveLength(0);
      expect(alarm).toBeNull();
      // Heal the injected condition. This probe writes one test KV entry but runs no runner code.
      yield* probe(place, { _tag: "put", key: "blocked", value: false });
      yield* Effect.sleep("5200 millis");
      const afterHeal = yield* entries;
      const attemptsBeforeRearm = yield* probe(place, { _tag: "get", key: "observed" });
      const afterHealAlarm = yield* probe(place, { _tag: "getAlarm" });
      log({ started, observed, alarm, before, afterHeal, attemptsBeforeRearm, afterHealAlarm });
      expect(afterHeal).toHaveLength(0);
      expect(attemptsBeforeRearm).toEqual(observed);
      expect(afterHealAlarm).toBeNull();
      yield* probe(place, { _tag: "setAlarm", at: Date.now() + 100 });
      const final = yield* until(entries, (es) => es.length > 0, 10);
      const attemptsFinal = yield* probe(place, { _tag: "get", key: "observed" });
      const total = numberOf(yield* statesOf(place, process), "total");
      log({
        started,
        observed,
        alarm,
        before,
        afterHeal,
        attemptsBeforeRearm,
        afterHealAlarm,
        final: final.map((e) => e.id),
        attemptsFinal,
        total,
      });
      expect(final.map((e) => e.id)).toEqual(["end:letter-1"]);
      expect(total).toBe(7);
    }),
  250_000,
);
