// G12: git's order and the in-the-way rule take checked ref names. Compile the exact bad expressions, never execute them.
import { expectTypeOf, it } from "@effect/vitest";
import type { Option } from "effect";
import type * as Ordering from "effect/Order";

import type * as Ref from "./Ref.ts";

// Plant: widen `Order` to `Order<string>`, or `inTheWay`'s parameters to `string`, so a `@ts-expect-error` line goes unused.
const checked = (text: string, texts: ReadonlyArray<string>, refOrder: typeof Ref.Order) => {
  // @ts-expect-error The order takes ref names, not plain strings.
  const order: Ordering.Order<string> = refOrder;
  // @ts-expect-error The ref asked about is a ref name, not a plain string.
  const ref: Parameters<typeof Ref.inTheWay>[0] = text;
  // @ts-expect-error The refs it is asked among are ref names, not plain strings.
  const among: Parameters<typeof Ref.inTheWay>[1] = texts;
  expectTypeOf<typeof Ref.Order>().toEqualTypeOf<Ordering.Order<Ref.RefName>>();
  expectTypeOf<ReturnType<typeof Ref.inTheWay>>().toEqualTypeOf<Option.Option<Ref.RefName>>();

  return [order, ref, among];
};

it("type: Ref.Order is an Order of RefName, and Ref.inTheWay takes and answers RefName, never a plain string", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(checked).toBeFunction();
});
