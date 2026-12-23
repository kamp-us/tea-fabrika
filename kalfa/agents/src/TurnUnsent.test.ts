import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { inputs, runs, services } from "./Program.test-support.ts";
import { quiet, rest, world } from "./ProgramTurnStart.test-support.ts";

// A project that asked for a turn reads `NoSession` as "nobody will ever say how it went", and tells a person that it was cut off.
// Plants: `said` fails for a prompt without a receipt; a new life counts a prompt it did not see as stopped.
for (const at of ["ask on its way", "answer on its way", "before dispatch"] as const)
  it.effect.prop(
    "C1 a prompt that was made and not taken yet is never read as cut off, also after a crash: " +
      at,
    { ...inputs, early: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const w = yield* world(draw);
        const one = yield* w.life(draw.early ? {} : { at });
        const { data } = yield* w.issue({ _tag: "prompt", text: draw.text });
        const { reference } = data;
        const isOpen = Effect.fnUntraced(function* ({ host }: Pick<typeof one, "host">) {
          expect(yield* host.said(reference)).toBeUndefined();
        });
        yield* isOpen(one);
        yield* quiet;
        yield* isOpen(one);
        const send = w.process.send(w.address, { _tag: "prompt", data }, { id: reference });
        if (!draw.early) {
          // The agent's side is taking it when its computer stops.
          yield* send;
          yield* one.reached;
        }
        yield* one.crash;
        const two = yield* w.life();
        yield* isOpen(two);
        yield* rest;
        yield* isOpen(two);
        yield* draw.early ? send : two.again;
        const wire = yield* w.next;
        yield* isOpen(two);
        yield* w.answer(wire);
        yield* w.hears(reference);
        expect(yield* two.host.said(reference)).toMatchObject({ how: "ended", text: "" });
      }).pipe(Effect.provide(services)),
    runs,
  );
