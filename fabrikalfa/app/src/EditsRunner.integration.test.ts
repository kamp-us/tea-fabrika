// The laws that see `edit` and `verify` installed as the app installs them, on the project's own runner.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Digest } from "effect/crypto";

import { really } from "./EditsReal.test-support.ts";
import { scene } from "./EditsRunner.test-support.ts";

// Plants: read a write's request under the name of `verify`; write the form of a commit as a pattern in both program files.
it.live(
  "E7 a typed job writes one edit and has it checked, also when the project's runner stops in the middle of the paid turn, and a fix sent before the write was answered starts no turn (F4)",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* scene;
        const job = yield* Effect.scoped(
          Effect.gen(function* () {
            const { start } = yield* on.life;
            const job = yield* start("write", "fix");
            yield* on.running;
            return job;
          }),
        );
        on.script.ends = true;
        const next = yield* on.life;
        const [event, ...others] = yield* next.end(job);
        expect(others).toEqual([]);
        expect(event).toMatchObject({
          name: "verified",
          data: { edit: { job: job.id, turn: on.paid[0], parent: on.base } },
        });
        expect(on.paid).toHaveLength(1);
        expect(yield* next.asked).toBe(1);
        expect(yield* next.rows).toMatchObject([
          { _tag: "asked" },
          { _tag: "taken" },
          { _tag: "accepted" },
          { _tag: "verified" },
        ]);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  120_000,
);

// Plant: refuse such a fix without a word.
it.live(
  "F4 a typed job whose builder never got a write hears that there is nothing to fix, and pays for nothing",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* scene;
        const at = yield* on.life;
        const job = yield* at.start("fix");
        expect(yield* at.end(job)).toMatchObject([{ name: "stopped", data: { why: "nothing" } }]);
        expect(on.paid).toEqual([]);
        expect(yield* at.asked).toBe(0);
        expect(yield* at.rows).toEqual([]);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  120_000,
);
