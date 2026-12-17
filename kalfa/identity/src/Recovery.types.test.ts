// Y6, the recovery's types: an `added` names no human, what `Sheet.signer` and `Sheet.make` answer, a sheet's words are redacted, and a key's three origins.
// They are checked by the compiler (`tsc`, and the root `typecheck`), not by a test run: each `@ts-expect-error` below is a mistake the plan names, and it must
// stay a compile error. The helper holds the law's lines and takes its values as parameters, and its `it` only names it.
import { expectTypeOf, it } from "@effect/vitest";
import type { Effect, Redacted, Result } from "effect";

import * as Change from "./Change.ts";
import type { WordsRefused } from "./Errors.ts";
import type * as Ids from "./Ids.ts";
import type { Origin } from "./Key.ts";
import * as Sheet from "./Sheet.ts";
import type { Signer } from "./Signed.ts";

// Y6. Plant: type `words` as `string` (the redacted line fails).
const recoveryTypes = (
  project: Ids.ProjectId,
  key: Ids.KeyId,
  seen: Ids.Revision,
  human: Ids.HumanId,
  words: Redacted.Redacted<string>,
  label: Sheet.Label,
) => {
  // @ts-expect-error an added names no human: the sheet and the device go to the signer's human
  const named = Change.Added.make({ project, sheet: key, seen, human });
  // @ts-expect-error an added says the revision the device read
  const unseen = Change.Added.make({ project, sheet: key });
  // @ts-expect-error typed words are redacted, never a plain text
  const plain = Sheet.signer("abandon", label);

  expectTypeOf(Sheet.signer(words, label)).toEqualTypeOf<
    Result.Result<Signer<never, never>, WordsRefused>
  >();
  expectTypeOf(Sheet.make(label)).toEqualTypeOf<Effect.Effect<Sheet.Sheet>>();
  expectTypeOf<Sheet.Sheet["words"]>().toEqualTypeOf<Redacted.Redacted<string>>();
  expectTypeOf<Sheet.Sheet["key"]>().toEqualTypeOf<Ids.KeyId>();
  expectTypeOf<Origin["_tag"]>().toEqualTypeOf<"created" | "granted" | "added">();
  expectTypeOf<WordsRefused["reason"]>().toEqualTypeOf<"count" | "unknown" | "checksum">();

  return [named, unseen, plain];
};

it("Y6 type: an added names no human and always says what it saw, Sheet.signer answers a Result of a Signer with no error and no need or WordsRefused, Sheet.make an Effect of a Sheet with no error and no need, a sheet's words are redacted, and a key comes in created, granted or added", () => {
  // These compile-time laws need tsc, which the lead runs after build.
  expectTypeOf(recoveryTypes).toBeFunction();
});
