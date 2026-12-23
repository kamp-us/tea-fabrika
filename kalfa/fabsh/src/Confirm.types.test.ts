import type { Effect } from "effect";
import { expectTypeOf, it } from "vitest";

import type { confirms, deliver, Confirmed, Offer, Press, Shown } from "./internal/Confirm.ts";
import type { Look, Looked, Submit } from "./terminal.ts";

it("CF4 type: a look has no way to say that something was sent", () => {
  expectTypeOf<Effect.Success<ReturnType<Look>>>().toEqualTypeOf<Looked>();
  expectTypeOf<Looked["_tag"]>().toEqualTypeOf<"open" | "choose" | "over" | "away">();
});

it("CF4 type: only an Enter on a question that was shown can send an answer", () => {
  type Sent = Parameters<ReturnType<typeof deliver>>[2];
  expectTypeOf<Sent>().toEqualTypeOf<Confirmed | undefined>();
  expectTypeOf<ReturnType<typeof confirms>>().toEqualTypeOf<Confirmed | undefined>();
  expectTypeOf<Parameters<typeof deliver>[0]>().toEqualTypeOf<Submit>();
  // Neither the question itself nor the same fields in another object will do.
  expectTypeOf<Offer>().not.toExtend<Confirmed>();
  expectTypeOf<Shown>().not.toExtend<Confirmed>();
  expectTypeOf<{ readonly question: Offer }>().not.toExtend<Confirmed>();
  expectTypeOf<{ readonly question: Offer }>().not.toExtend<Shown>();
});

it("CF4 type: a key names every question that may be on the screen, and only one in full can be confirmed", () => {
  expectTypeOf<Press["shown"]>().toEqualTypeOf<Shown | undefined>();
  expectTypeOf<Press["listed"]>().toEqualTypeOf<readonly Offer[]>();
  expectTypeOf<Parameters<typeof confirms>[0]>().toEqualTypeOf<Pick<Press, "shown">>();
});
