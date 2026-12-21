import { expectTypeOf, it } from "vitest";

import {
  check,
  hint,
  type Checked,
  type Choices,
  type Hint,
  type Selected,
  type Step,
} from "./index.ts";

it("type: hints and checked data have separate boundaries", () => {
  expectTypeOf<Hint>().not.toExtend<Checked>();
  expectTypeOf<ReturnType<typeof hint>>().toEqualTypeOf<Hint>();
  expectTypeOf<Parameters<typeof check>[0]>().toEqualTypeOf<string>();
  expectTypeOf<Parameters<typeof check>[2]>().toEqualTypeOf<Choices>();
  expectTypeOf<Selected>().not.toHaveProperty("implementation");
  expectTypeOf<Step>().not.toHaveProperty("start");
  expectTypeOf<Step>().not.toHaveProperty("alias");
});
