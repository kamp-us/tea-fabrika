// B4, the types of the text the checks write: only text a check read back may be read with no second check. They are checked by the compiler (`tsc`, and the
// root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must stay a compile error. The helper holds the
// law's lines and takes its values as parameters, and its `it` only names it, so the file also runs under vitest by path.
import { expectTypeOf, it } from "@effect/vitest";
import type { Schema } from "effect";

import type { Metadata } from "../Entry.ts";
import * as Checks from "./checks.ts";
import type * as Provider from "./provider.ts";

// Plant: make `BodyText` or `MetadataText` a plain `string` (the plain-text and the other-kind lines compile); give the two one brand (the other-kind lines
// compile); type a part of `Checked` or `Kept` as `string` (its reader's line fails).
const textTypes = (plain: string, checked: Checks.Checked, kept: Provider.Kept) => {
  // Each reader takes its own kind of text, from the checks and from what a provider keeps.
  expectTypeOf(Checks.bodyOf(checked.body)).toEqualTypeOf<Schema.Json>();
  expectTypeOf(Checks.bodyOf(kept.body)).toEqualTypeOf<Schema.Json>();
  expectTypeOf(Checks.metadataOf(checked.metadata)).toEqualTypeOf<Metadata>();
  expectTypeOf(Checks.metadataOf(kept.metadata)).toEqualTypeOf<Metadata>();

  // @ts-expect-error a plain text is no body's text: nothing read it back
  const plainBody = Checks.bodyOf(plain);
  // @ts-expect-error a plain text is no metadata's text: nothing read it back
  const plainMetadata = Checks.metadataOf(plain);
  // @ts-expect-error a body's text may be no record
  const bodyAsMetadata = Checks.metadataOf(checked.body);
  // @ts-expect-error metadata's text is not a body's
  const metadataAsBody = Checks.bodyOf(checked.metadata);

  return [plainBody, plainMetadata, bodyAsMetadata, metadataAsBody];
};

it("B4 type: the text of a body and the text of metadata are read back only as what the checks made them, and a plain text is neither", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(textTypes).toBeFunction();
});
