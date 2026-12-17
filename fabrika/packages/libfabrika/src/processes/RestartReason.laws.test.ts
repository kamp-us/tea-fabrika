import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import { expectTypeOf } from "vitest";

import { A, again } from "./Process.test-support.ts";
import { StartAgain } from "./Process.ts";
import {
  invalidReasons,
  legacyReasonExamples,
  legacyReasons,
  overlongReasons,
} from "./RestartReason.test-support.ts";

it("R1: a fresh restart admits just the manual word and the crash phases", () => {
  expectTypeOf<Parameters<typeof StartAgain.make>[0]["reason"]>().toEqualTypeOf<
    "restart" | "step" | "saved_letter" | "interrupted"
  >();

  fc.assert(
    fc.property(legacyReasons, overlongReasons, (legacy, overlong) => {
      const { reason: _old, ...fields } = again(A);
      const decode = Schema.decodeUnknownSync(StartAgain);
      for (const reason of ["restart", "step", "saved_letter", "interrupted"] as const) {
        expect(decode({ ...fields, reason })).toEqual(StartAgain.make({ ...fields, reason }));
      }
      for (const reason of [legacy, ...invalidReasons(overlong)]) {
        const input = reason === undefined ? fields : { ...fields, reason };
        expect(() => decode(input)).toThrow();
      }
    }),
    {
      seed: 119120,
      numRuns: 100,
      examples: legacyReasonExamples.map((reason) => [reason, "x".repeat(258)]),
    },
  );
});
