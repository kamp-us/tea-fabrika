// One terminal reply, fabrika/: a program's refusal kept under its registered name and stable letter
// (Tier 1, P13). Insert-only: the first reply remembered stays, and a later one changes nothing.
import { Machine } from "@demlik/tea/effect";
import { Schema } from "effect";

import { InputId } from "../../Id.ts";
import { Refusal } from "../Program.ts";

/** @internal */
export const Reply = Schema.Struct({
  name: Schema.NonEmptyString,
  /** The stable letter, `Incoming.id`; never the envelope's input ID. */
  id: Schema.NonEmptyString,
  /** The envelope's input ID the first refusal answered. */
  parent: InputId,
  by: Schema.NonEmptyString,
  for: Schema.NonEmptyString,
  /** Binds the checked writer and the original input, as a delivery receipt does. */
  digest: Schema.NonEmptyString,
  answer: Schema.TaggedStruct("refused", Refusal.fields),
});

/** @internal */
export const Model = Schema.TaggedUnion({
  empty: {},
  remembered: { reply: Reply },
});

/** @internal The one Msg: remember a reply. */
export const Remember = Schema.TaggedStruct("remember", { reply: Reply });

/** @internal */
export const reply = Machine.make({
  model: Model,
  msg: Remember,
  cmds: [],
  init: (saved) => [saved ?? Model.cases.empty.make({}), []],
  update: {
    remember: (s, m) => [
      s._tag === "empty" ? Model.cases.remembered.make({ reply: m.reply }) : s,
      [],
    ],
  },
});
