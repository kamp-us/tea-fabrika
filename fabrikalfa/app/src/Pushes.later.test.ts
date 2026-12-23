// The writer of a later day: this pack's own, but for one reason that it does not have yet. A pack holds one writer, so this law has a file
// of its own. The reason comes from the writer's saved event, as it will then, and never from the law's own hand.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type * as changerequest from "@kalfa/fabrika/changerequest";
import { Program } from "@kalfa/program";
import { Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";
import { vi } from "vitest";

import { scene } from "./Pushes.test-support.ts";

const why = "a reason of next year";
vi.mock("@kalfa/fabrika/changerequest", async (load) => {
  const real = await load<typeof changerequest>();
  const { args, inputs, events } = real.declaration;
  const refused = Schema.Struct({ ...events.refused.fields, why: Schema.String });
  const declaration = Program.make("changerequest", {
    args,
    inputs: { propose: inputs.propose, push: inputs.push },
    events: { ...events, refused },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const refuse = ({ job, turn }: { readonly job: string; readonly turn: string }) =>
    Effect.gen(function* () {
      const request = (yield* Program.Step).id;
      yield* Program.emit(declaration, "refused", { job, turn, request, why, head: null });
    });
  const implementation = Program.implement(declaration, {
    inputs: { propose: refuse, push: refuse },
  });
  return { ...real, declaration, implementation };
});

// Plant (R2): save only the reasons that the writer has today.
it.effect("R2 a reason that the writer does not have yet is saved and handed on as it is", () =>
  Effect.gen(function* () {
    const s = yield* scene;
    const life = yield* s.life;
    const job = yield* life.start("wired", 1);
    const made = yield* s.verified(life, job, yield* s.commits(s.root, ["a"]));
    yield* life.send(job, "submit-1", {
      _tag: "submit",
      data: { edit: made.edit as unknown as Schema.JsonObject, check: made.check },
    });
    const receipts = yield* life.step(job.to.id, "receipts");
    expect(yield* receipts.told(1)).toMatchObject([{ name: "stuck", data: { why } }]);
    expect(yield* life.rows("pushes/trial")).toMatchObject([
      { _tag: "given" },
      { _tag: "ended", end: { _tag: "refused", why } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);
