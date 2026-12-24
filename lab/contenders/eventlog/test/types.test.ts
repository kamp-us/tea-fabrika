// T10. The compile errors are checked by `tsc`: each `@ts-expect-error` line fails the type check if the error goes away.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";
import { disk, layerDisk } from "../journals.ts";
import { connect, emit, read, spawn } from "../kernel.ts";
import { Brief } from "../programs/brief.ts";
import { active, Archived, Notes, Saved } from "../programs/notes.ts";
import { Changed, Watch } from "../programs/watch.ts";

it.effect(
  "T10 types: a missing requirement, a write from read-only code, typed errors, typed inputs",
  () =>
    Effect.gen(function* () {
      const notes = yield* spawn(Notes, "n");
      const watch = yield* spawn(Watch, "w");
      const brief = yield* spawn(Brief, "b");

      // 1. A missing requirement does not compile: Watch's scan needs the Host, and nobody gave one.
      const scan = watch.send("scan", { folder: "docs" });
      const provided = scan.pipe(Effect.provide(layerDisk(disk())));
      // @ts-expect-error  Type 'Host' is not assignable to type 'never'.
      const run = () => Effect.runPromise(provided);

      // 2. Read-only code cannot write: `query` gives a Reader and no Tx, so the Tx requirement is left over.
      const readOnly = notes.query(
        Effect.andThen(read(active), emit(Archived({ id: "n1" }))),
      );
      // @ts-expect-error  Type 'Tx' is not assignable to type 'never'.
      const run2 = () => Effect.runPromise(readOnly);
      // The honest limit: it is a compile error only. Nothing stops `emit` at run time but the missing service.
      expect((yield* Effect.exit(readOnly as Effect.Effect<void>))._tag).toBe(
        "Failure",
      );

      // 3. Errors are typed: the error channel of `send` names what can go wrong.
      const error = yield* Effect.flip(
        notes.send("save", { text: 1 as unknown as string }),
      );
      const tag: "BadInput" | "Stale" | "FoldFailed" = error._tag;
      expect(tag).toBe("BadInput");

      // 4. Inputs and event payloads are typed.
      // @ts-expect-error  Type 'number' is not assignable to type 'string'.
      const bad = () => notes.send("save", { text: 1 });
      // @ts-expect-error  "savee" is not a step of Notes
      const typo = () => notes.send("savee", { text: "x" });
      // @ts-expect-error  Property 'text' is missing
      const half = () => Saved({ id: "n1" });

      // 5. A connection whose event does not fit the receiving step's input does not compile.
      const wrong = () =>
        // @ts-expect-error  a Saved note is not a Change, so it cannot feed brief.changed
        connect({ from: "n", event: Saved, to: brief, input: "changed" });
      const right = () =>
        connect({ from: "w", event: Changed, to: brief, input: "changed" });
      void [run, run2, bad, typo, half, wrong, right, Schema];
    }).pipe(Effect.provide(layerDisk(disk()))),
);
