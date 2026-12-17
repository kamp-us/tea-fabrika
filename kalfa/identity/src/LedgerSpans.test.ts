// LG10, the spans on the Ledger: a kept submit's identity.submit is the parent of the Ledger's own read and append, a refused one appends nothing, a change
// an admission said no to is refused NotAdmitted, and no span holds a body, a signature or a reason's text. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Option, type Tracer } from "effect";
import { Base64Url } from "effect/encoding";

import { flipped, sceneTexture, submittedFor } from "./History.test-support.ts";
import { Held } from "./internal/held.ts";
import { Kept } from "./Kept.ts";
import { SEED, watched } from "./Keys.test-support.ts";
import { doorStep, ledgerWith, type Undoing } from "./Ledger.test-support.ts";
import { Membership } from "./Membership.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { MembershipLog } from "./MembershipLog.ts";

const parentOf = (span: Tracer.Span): string | undefined =>
  Option.getOrUndefined(Option.map(span.parent, (parent) => parent.spanId));

// LG10. Plant: append before `apply`; the reason text copied into Identity's span; the log runs its calls outside the caller's span.
it.effect.prop(
  "LG10 spans: through Membership over the log, a kept submit's identity.submit is the parent of its ledger.read and ledger.append, a value the door refuses makes no ledger.append, one an admission undoes says refused and NotAdmitted, and no span holds a body, a signature or an admission's reason text",
  { scene: sceneTexture },
  ({ scene }) =>
    Effect.gen(function* () {
      const { items } = submittedFor(scene);
      const control: Undoing = { refuse: () => false };
      const ledger = yield* Layer.build(ledgerWith(control));
      const log = Context.get(
        yield* Layer.build(
          MembershipLedger.layer.pipe(Layer.provide(Layer.succeedContext(ledger))),
        ),
        MembershipLog,
      );
      const membership = yield* Membership.make.pipe(Effect.provideService(MembershipLog, log));
      let held = Held.empty;
      const seen = new Set<string>();

      // A forged created at the end, so a refused value is reached on every history.
      const forged = items[0] === undefined ? [] : [{ signed: flipped(items[0].signed, 0, 0) }];

      for (const [index, item] of [...items, ...forged].entries()) {
        const value = new Kept({ signed: item.signed, keptAt: 0 });

        if (Option.isSome(held.find(value.signed))) {
          continue;
        }

        const [answer, next] = doorStep(held, value);
        const undo = answer === "kept" && index % 4 === 3;

        control.refuse = () => undo;
        const { spans } = yield* watched(membership.submit(item.signed));
        control.refuse = () => false;

        const submit = spans.find((span) => span.name === "identity.submit");
        const label = `value ${index} (${undo ? "undone" : answer})`;
        const appends = spans.filter((span) => span.name === "ledger.append");
        const reads = spans.filter((span) => span.name === "ledger.read");

        expect(submit, `${label}: one identity.submit`).toBeDefined();
        expect(
          reads.length > 0 && reads.every((span) => parentOf(span) === submit?.spanId),
          `${label}: its reads are its children`,
        ).toBe(true);

        if (answer === "kept") {
          expect(appends.map(parentOf), `${label}: one append, its child`).toEqual([
            submit?.spanId,
          ]);
        } else {
          expect(appends, `${label}: no append`).toEqual([]);
        }

        if (undo) {
          expect(submit?.attributes.get("kalfa.identity.answer"), `${label}: refused`).toBe(
            "refused",
          );
          expect(submit?.attributes.get("kalfa.identity.reason"), `${label}: NotAdmitted`).toBe(
            "NotAdmitted",
          );
        } else if (answer === "kept") {
          held = next;
        }

        const texts = [item.signed.body.trim(), Base64Url.encode(item.signed.signature), "undone"];

        for (const span of spans) {
          for (const [name, attribute] of span.attributes) {
            for (const text of texts) {
              expect(
                String(attribute).includes(text),
                `${label}: ${span.name} ${name} holds no body, signature or reason text`,
              ).toBe(false);
            }
          }
        }

        seen.add(undo ? "undone" : answer === "kept" ? "kept" : "refused");
      }

      expect(
        seen.has("kept") && seen.has("refused"),
        "a kept and a refused value are reached",
      ).toBe(true);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 50, seed: SEED }, timeout: 120_000 },
);
