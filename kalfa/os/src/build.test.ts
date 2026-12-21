import { expect, expectTypeOf, it } from "@effect/vitest";
import { type BuildError, buildProgram } from "@kalfa/os/build";
import { ProgramVersion } from "@kalfa/os/version";
import { Arbitrary, type Effect, type FileSystem, type Path, Schema } from "effect";
import type { Digest } from "effect/crypto";

import { depth, number } from "./build.test-support.ts";

const hex = Arbitrary.array(Arbitrary.schema(Schema.Literals([..."0123456789abcdef"])), {
  minLength: 64,
  maxLength: 64,
}).pipe(Arbitrary.map((digits) => digits.join("")));

it.prop(
  "V4 the version schema accepts exactly 64 lowercase hexadecimal digits",
  { version: hex, index: number, extra: number },
  ({ version, index, extra }) => {
    const position = index % version.length;
    const replace = (character: string) =>
      version.slice(0, position) + character + version.slice(position + 1);
    const isVersion = Schema.is(ProgramVersion);
    expect(isVersion(version)).toBe(true);
    expect(isVersion(version.slice(0, position))).toBe(false);
    expect(isVersion(version + extra)).toBe(false);
    expect(isVersion(replace("A"))).toBe(false);
    expect(isVersion(replace("g"))).toBe(false);
    expect(isVersion(version + "\n")).toBe(false);
  },
  depth,
);

it("V7 type: the build needs the host's three services and returns a branded version", () => {
  expectTypeOf(buildProgram).toEqualTypeOf<
    (options: {
      readonly entry: string;
      readonly target: string;
    }) => Effect.Effect<
      { readonly version: ProgramVersion; readonly source: string; readonly hostSource: string },
      BuildError,
      FileSystem.FileSystem | Path.Path | Digest.Digest
    >
  >();
});
