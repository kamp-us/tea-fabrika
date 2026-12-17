// The words the push laws (U1 to U8 of ticket 3223) and the push route of the gateway Worker say to each other, on the stand-in and on real
// workerd alike: the value a law pushes, how the route reads a push from its query, and how it answers. It is a file of its own, so the
// Worker bundles the schemas and no test tool, and `gateway-wire.test-support.ts` stays as it is.
import { Schema } from "effect";

import { Target } from "./Connection.ts";

/** The value a push law sends: a whole number and a text, so a value the schema refuses is one number away. */
export const Pushed = Schema.Struct({ n: Schema.Int, text: Schema.String });

/**
 * The value as the route reads it from its query: any finite number, so a value `Pushed` refuses (a number that is not whole) reaches `push`, which
 * must refuse it there.
 */
export const LoosePushedText = Schema.fromJsonString(
  Schema.Struct({ n: Schema.Finite, text: Schema.String }),
);

/** Who a push goes to, as the route reads it from its query. */
export const TargetText = Schema.fromJsonString(Target);

/** How one push ended: `ok`, or the reason of the `FormatError` it failed with. */
export const PushOutcome = Schema.Literals(["ok", "text", "message", "method", "value"]);

/** The raw platform tags of a socket the class accepts itself, as the `stranger` route reads them from its query. */
export const RawTagsText = Schema.fromJsonString(Schema.Array(Schema.String));
