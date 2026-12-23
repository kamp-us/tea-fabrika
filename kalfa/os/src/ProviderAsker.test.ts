// Whose access a call is checked against when the step that makes it was woken by nobody: by the end of a process it watched.
import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Schema } from "effect";

import { room, world } from "./Bindings.test-support.ts";
import { each, times } from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";
import { draws } from "./Tree.test-support.ts";

// B38. Plant: hand the step the signal's own metadata, and nobody may make the call.
it.effect.prop(
  "B38 property: a call in a step that handles a watched process's end goes by the access of the person who asked for the watch, as it is when the call is made",
  draws,
  (draw) =>
    each(
      [
        ["guest", true],
        ["guest", false],
        ["owner", false],
      ] as const,
      ([by, stays]) =>
        Effect.gen(function* () {
          const seen: Array<Effect.Success<typeof ProcessLedger.acting>> = [];
          // A script's step cannot watch a process yet, so this reads what its call would: whom the step acts for.
          const watcher = Program.make("watcher").pipe(
            Program.inputs(Schema.Union([Schema.Literal("watch"), Process.Down]), function* (one) {
              if (one === "watch") yield* Process.monitor(Process.Name.make("nobody"));
              else seen.push(yield* ProcessLedger.acting);
            }),
          );
          const f = yield* world(draw, {
            extra: { programs: [watcher], services: Context.empty() },
          });
          yield* f.add("public", "far", "far", "own");
          yield* f.setup("far");
          for (const relation of ["reader", "user"]) yield* f.grant("far", relation);
          const to = yield* f.start("watcher", watcher);
          if (by === "owner") yield* f.tell(to, "watch");
          else yield* f.asGuest(to, "watch");
          yield* still;
          if (!stays) yield* f.grant("far", "user", f.them, "Delete");
          expect(seen).toHaveLength(1);
          const { job, metadata } = seen[0]!;
          const may = (at: string) =>
            f.ledger.transaction((tx) => f.guard.allowed(tx, job, metadata, at));
          expect(yield* may(room), by).toBe(true);
          expect(yield* may("far"), by + stays).toBe(by === "owner" || stays);
        }),
    ),
  times,
);
