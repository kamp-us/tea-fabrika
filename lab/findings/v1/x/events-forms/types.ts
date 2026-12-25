/** What the types say, checked by `npx tsc --noEmit -p findings/v1`. Nothing here runs. */
import { Schema } from "effect";

import * as lab from "../../../../candidates/joined/kalfa/index.ts";
import * as refusing from "./kernel-refuse/index.ts";
import * as mended from "./kernel/index.ts";

type Is<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const yes = <_T extends true>() => {};
const inputs = {};
const Inner = Schema.TaggedStruct("inner", { n: Schema.Int });

// The lab's kernel refuses text and a list, and lets an own `_tag` through.
// @ts-expect-error text is no record of fields
lab.Program.make("x", { inputs, events: { told: Schema.String } });
// @ts-expect-error a list is no record of fields
lab.Program.make("x", { inputs, events: { told: Schema.Array(Schema.Int) } });
const Own = lab.Program.make("x", { inputs, events: { told: { _tag: Schema.String } } });
/** The type says "told". The value says what the program put there. */
export const name = (event: lab.Program.Event<typeof Own>): "told" => event._tag;
const Tagged = lab.Program.make("x", { inputs, events: { told: Inner } });
yes<Is<lab.Program.Event<typeof Tagged>, never>>();

// The lab's kernel says that an input may ask for the event's name. A connection never gives it.
const Told = lab.Program.make("a", { inputs, events: { told: { n: Schema.Int } } });
const Wants = lab.Program.make("b", {
  inputs: { hear: { _tag: Schema.Literal("told"), n: Schema.Int } },
});
yes<Is<lab.Connection.InputFor<typeof Wants, lab.Program.Event<typeof Told>>, "hear">>();
yes<Is<mended.Connection.InputFor<typeof Wants, (typeof Told)["events"]["told"]["Type"]>, never>>();

// The mended kernel: the name and the value, each true.
const Whole = mended.Program.make("x", { inputs, events: { told: Inner } });
yes<Is<mended.Program.Event<typeof Whole>["_tag"], "told">>();
yes<Is<mended.Program.Event<typeof Whole>["event"]["_tag"], "inner">>();

// The kernel that refuses does so at compile time too.
refusing.Program.make("x", {
  inputs,
  events: { told: { n: Schema.Int }, also: Schema.Struct({ n: Schema.Int }) },
});
// @ts-expect-error a field `_tag`
refusing.Program.make("x", { inputs, events: { told: { _tag: Schema.String } } });
// @ts-expect-error a tagged struct
refusing.Program.make("x", { inputs, events: { told: Inner } });
