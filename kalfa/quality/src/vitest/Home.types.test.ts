// The fresh home's types: only the compiler checks these, so the body holds type checks only. A `@ts-expect-error`
// line must not compile; a plant that lets it compile leaves the directive unused, which fails the typecheck.
//
// Plant: `freshHome` takes `folder: string` again: the directive is unused and the parameter is not a RunFolder.
import { describe, expectTypeOf, it } from "@effect/vitest";

import type { freshHome } from "./Home.ts";
import type { RunFolder } from "./RunFolder.ts";

describe("type", () => {
  it("freshHome takes only a RunFolder, never a plain string folder", () => {
    expectTypeOf<Parameters<typeof freshHome>[1]>().toEqualTypeOf<RunFolder>();
    // @ts-expect-error a plain string folder is not a run folder
    expectTypeOf<typeof freshHome>().toBeCallableWith({}, "/tmp", {
      platform: "linux",
      homedir: "/h",
    });
  });
});
