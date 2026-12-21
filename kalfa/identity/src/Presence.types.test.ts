import { expectTypeOf, it } from "@effect/vitest";
import type { Result } from "effect";

import type {
  KeyId,
  PasskeyId,
  Presence,
  PresenceRefused,
  Sender,
  Signer,
  Signed,
} from "./index.ts";

it("P1 type: passkey proof is synchronous and a passkey is never a signer or a command", () => {
  expectTypeOf<ReturnType<typeof Presence.check>>().toEqualTypeOf<
    Result.Result<Presence.Present, PresenceRefused>
  >();
  expectTypeOf<PasskeyId>().not.toExtend<KeyId>();
  expectTypeOf<KeyId>().not.toExtend<PasskeyId>();
  expectTypeOf<Signer<never, never>["key"]>().toEqualTypeOf<KeyId>();
  expectTypeOf<Signed.Signed["key"]>().toEqualTypeOf<KeyId>();
  expectTypeOf<keyof Extract<Sender, { _tag: "command" }>>().toEqualTypeOf<
    "_tag" | "key" | "actsFor"
  >();
});
