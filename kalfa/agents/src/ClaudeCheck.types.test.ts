import { expect, expectTypeOf, it } from "vitest";

import { type check, line, type Own } from "./ClaudeCheck.run.test-support.ts";

it("type: R3 the check can say only a text that it spells out itself", () => {
  const foreign: string = JSON.parse('"leaked"');
  expectTypeOf<Parameters<typeof check>[0]["say"]>().toEqualTypeOf<(line: Own) => void>();
  expectTypeOf(foreign).not.toExtend<Own>();
  // @ts-expect-error A text from anywhere else has no way into a line.
  expectTypeOf(line`a word ${foreign}`).toEqualTypeOf<Own>();
  expect(line`turn ${1} of ${"haiku"}, ${line`own`}`).toBe("turn 1 of haiku, own");
});
