/** The first version of the program, and the later ones that change the shape of what it answers. */
import { Effect, Schema } from "effect";

import { Hold, type Version } from "./kit.ts";

class Taken extends Schema.TaggedError<Taken>()("Taken", { by: Schema.String }) {}
class Taken2 extends Schema.TaggedError<Taken2>()("Taken", {
  by: Schema.String,
  since: Schema.Number,
}) {}

export const first: Version = {
  reply: Hold,
  answer: (hold) => hold,
  error: Taken,
  taken: (by) => new Taken({ by }),
};
const more = Schema.Struct({ ...Hold.fields, held: Schema.Number });
const less = Schema.Struct({ room: Schema.String, hour: Schema.Number });
const other = Schema.Struct({ ...Hold.fields, hour: Schema.String });

/** Each later version declares its migration, which only the way `version` reads. */
export const later = {
  same: first,
  "a new required field": {
    ...first,
    reply: more,
    answer: (hold, held) => ({ ...hold, held }),
    // The old reply does not say how many she held, so the author must choose a word for "not known".
    outcomes: ({ State }) => ({
      claim: { 1: State.migration(Hold, (old) => ({ ...old, held: -1 })) },
    }),
  },
  "a field taken out": {
    ...first,
    reply: less,
    answer: ({ hour, room }) => ({ room, hour }),
    outcomes: ({ State }) => ({
      claim: { 1: State.migration(Hold, ({ hour, room }) => ({ room, hour })) },
    }),
  },
  "a changed type": {
    ...first,
    reply: other,
    answer: (hold) => ({ ...hold, hour: `${hold.hour}:00` }),
    outcomes: ({ State }) => ({
      claim: { 1: State.migration(Hold, (old) => ({ ...old, hour: `${old.hour}:00` })) },
    }),
  },
  "a changed declared failure": {
    ...first,
    error: Taken2,
    taken: (by) => new Taken2({ by, since: 7 }),
    outcomes: ({ State }) => ({
      Taken: { 1: State.migration(Taken, ({ by }) => new Taken2({ by, since: 0 })) },
    }),
  },
  "a default for the new field": {
    ...first,
    reply: Schema.Struct({
      ...Hold.fields,
      held: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    }),
    answer: (hold, held) => ({ ...hold, held }),
  },
  "the same type with another meaning": {
    ...first,
    // The hour is minutes since midnight now, and is a number still.
    answer: (hold) => ({ ...hold, hour: hold.hour * 60 }),
    outcomes: ({ State }) => ({
      claim: { 1: State.migration(Hold, (old) => ({ ...old, hour: old.hour * 60 })) },
    }),
  },
  "the reply taken out": { error: first.error, taken: first.taken },
  "a mend: the new shape or the old one": {
    ...first,
    reply: Schema.Union([other, Hold]),
    answer: (hold) => ({ ...hold, hour: `${hold.hour}:00` }),
  },
} satisfies Record<string, Version>;
export type Change = keyof typeof later;

/** A version whose input gives no reply, for a reply that is new. */
export const silent: Version = { error: first.error, taken: first.taken };
/** A reply whose saved form is not its form in memory. */
export const dated: Version = {
  ...first,
  reply: Schema.Struct({ at: Schema.Date }),
  answer: () => ({ at: new Date(0) }),
};
