// TH2: the fabrika home's types. Only the compiler checks these, so the body holds type checks only. A
// `@ts-expect-error` line must not compile; a plant that lets it compile leaves the directive unused, which fails the
// typecheck.
//
// Plant: `fabrikaHome` takes `folder: string` again: the directive is unused and the parameter is not a RunFolder.
import { describe, expectTypeOf, it } from "@effect/vitest";
import type { RunFolder } from "@kalfa/quality/vitest";
import type { fabrikaHome } from "./testhome.ts";

describe("type", () => {
  it("TH2 fabrikaHome takes only a RunFolder, never a plain string folder", () => {
    expectTypeOf<Parameters<typeof fabrikaHome>[1]>().toEqualTypeOf<RunFolder>();
    // @ts-expect-error a plain string folder is not a run folder
    expectTypeOf<typeof fabrikaHome>().toBeCallableWith({}, "/tmp");
  });
});
