// The laws that see `edit` and `verify` installed as the app installs them, on the project's own runner.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Digest } from "effect/crypto";

import { really } from "./EditsReal.test-support.ts";
import { GOES_ON, refusedOf, scene, sceneOf } from "./EditsRunner.test-support.ts";
import { texts, versionOf } from "./RoleBriefs.test-support.ts";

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
          { _tag: "asked", roleBrief: versionOf(texts.builder) },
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

// Plant: set the flag when the write is sent, so that an early fix starts a turn.
it.live(
  "F4 an early fix handed over again under its own id starts nothing, while the write runs, after its answer and after a restart, and one under a new id starts one turn",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* sceneOf(GOES_ON);
        // One goes through the job, which makes a message for its builder, and one straight to the builder.
        const early = (at: Effect.Success<typeof on.life>, job: Parameters<typeof at.fix>[0]) =>
          Effect.andThen(at.fix(job, "early"), at.fix(job, "straight", true));
        const job = yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* on.life;
            const job = yield* at.start("write");
            yield* on.running;
            yield* early(at, job);
            yield* at.refused(job, 2);
            yield* early(at, job);
            return job;
          }),
        );
        on.turn.turn = "echo c > c; git add -A; git commit -q -m c";
        yield* Effect.scoped(
          Effect.gen(function* () {
            const at = yield* on.life;
            yield* early(at, job);
            on.script.ends = true;
            expect(yield* at.end(job)).toMatchObject([{ name: "edited", data: { made: 2 } }]);
            yield* early(at, job);
          }),
        );
        const at = yield* on.life;
        yield* early(at, job);
        // This one comes after all of those, so by its answer the builder has seen them.
        yield* at.fix(job, "new");
        expect(yield* at.end(job, 2)).toMatchObject([
          { name: "edited", data: { made: 2 } },
          { name: "edited", data: { made: 1 } },
        ]);
        expect(on.paid).toHaveLength(2);
        expect(yield* at.asked).toBe(2);
        const rows = (yield* at.rows) as unknown as readonly {
          readonly _tag: string;
          readonly request: string;
        }[];
        expect(rows.map(({ _tag, request }) => `${_tag} ${request}`)).toEqual([
          "asked input-0:write",
          "taken input-0:write",
          "accepted input-0:write",
          "asked input-0:new",
          "taken input-0:new",
          "accepted input-0:new",
        ]);
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  120_000,
);

// The pack's own law in `Edit.test.ts` holds the same by hand, since the pack may not import the checker. Plant: put a check back on `notes` of a fix.
it.live(
  "P1 the script checker joins the notes of a review, and the reason of each program that stops, to a fix",
  () =>
    really(
      Effect.gen(function* () {
        const again = " max 1 then -> stopped";
        const lines = [
          "@reviewer: changes -> @worker.fix { notes: notes }",
          "@reviewer: stuck -> @worker.fix { notes: why }",
          "@worker: stuck -> @worker.fix { notes: why }" + again,
          "@checker: failed -> @worker.fix { notes: why }",
          "@build: failed -> @worker.fix { notes: why }",
          "@lander: failed -> @worker.fix { notes: why }",
        ];
        // The last one shows that it does look: a number is no text.
        const wrong = "@worker: edited -> @worker.fix { notes: made }";
        const [none, ...said] = yield* refusedOf(["", ...lines, wrong + again]);
        expect(none).toBe(null);
        const last = said.pop();
        expect(last).toContain("made");
        expect(said).toEqual(lines.map(() => null));
      }).pipe(Effect.provide(Digest.layerWebCrypto)),
    ),
  120_000,
);
