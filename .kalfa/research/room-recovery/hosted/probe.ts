import { writeFileSync } from "node:fs";

it.live(
  "local workerd | isolate the one alarm when the Waker goes missing",
  () =>
    Effect.gen(function* () {
      const ledgerName = fresh("lost");
      const ledger = yield* remote(ledgerName, "observer");
      const active = placeIn(ledgerName, "drop-control");
      const stalled = placeIn(ledgerName, "drop-stalled");
      const subjects = [
        [active, "control:1"],
        [stalled, "stalled:1"],
      ] as const;
      const log = (data: unknown) =>
        writeFileSync(join(import.meta.dirname, "probe.json"), JSON.stringify(data, null, 2));
      for (const [place, process] of subjects) {
        expect(yield* post(path("start", place), { process, program: "shower" })).toMatchObject({
          body: { _tag: "started" },
        });
        expect(yield* probe(place, { _tag: "getAlarm" })).toBeTypeOf("number");
      }
      // Deliberate fault injection. This says nothing about spontaneous alarm loss.
      yield* probe(stalled, { _tag: "clearAlarm" });
      expect(yield* probe(stalled, { _tag: "getAlarm" })).toBeNull();
      for (const [place] of subjects) {
        const reset = yield* Effect.exit(probe(place, { _tag: "abort" }));
        expect(Exit.isFailure(reset), "the fixture must break the in-flight call").toBe(true);
      }
      // From this point until the first observation, contact only the separate Ledger.
      const inboxes: number[] = [];
      for (const [, name] of subjects) {
        const append = send(ledger, name, "letter-1", { _tag: "add", n: 7 });
        const first = yield* append;
        expect(yield* append).toEqual(first);
        inboxes.push((yield* entriesOf(ledger, "inbox/" + name)).length);
      }
      expect(inboxes).toEqual([1, 1]);
      const started = Date.now();
      yield* Effect.sleep("5200 millis");
      const output = (name: string) => entriesOf(ledger, "outputs/" + name);
      const control = yield* output("control:1");
      const missing = yield* output("stalled:1");
      const before = {
        elapsedMs: Date.now() - started,
        inboxes,
        control: control.map((e) => e.id),
        stalled: missing.map((e) => e.id),
      };
      log(before);
      expect(before.control).toEqual(["end:letter-1"]);
      expect(before.stalled).toHaveLength(0);
      expect(yield* probe(stalled, { _tag: "getAlarm" })).toBeNull();
      yield* probe(stalled, { _tag: "setAlarm", at: Date.now() + 50 });
      const final = yield* until(output("stalled:1"), (es) => es.length > 0, 10);
      expect(final.map((e) => e.id)).toEqual(["end:letter-1"]);
      // Give the host two more alarms. Each handler must set its own next recheck.
      for (let count = 0; count < 2; count++) {
        const at = Date.now() + 50;
        yield* probe(stalled, { _tag: "setAlarm", at });
        const next = yield* until(
          probe(stalled, { _tag: "getAlarm" }),
          (value) => typeof value === "number" && value > at,
          10,
        );
        expect(next).toBeGreaterThan(at);
      }
      const duplicate = yield* output("stalled:1");
      const total = numberOf(yield* statesOf(stalled, "stalled:1"), "total");
      log({
        ...before,
        rearmed: final.map((e) => e.id),
        afterExtraAlarms: duplicate.map((e) => e.id),
        total,
      });
      expect(duplicate).toEqual(final);
      expect(total).toBe(7);
    }),
  60_000,
);
