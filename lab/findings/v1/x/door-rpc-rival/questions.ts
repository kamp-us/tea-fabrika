/**
 * What an author of the rival must write more to be served: the argument of each question. In the programs it stands
 * only as a type beside `read`, so nothing at run time knows it. The inbox's author wrote this map already, by hand.
 */
import { Schema } from "effect";

const Slot = Schema.Struct({ room: Schema.String, hour: Schema.Number });
export const reservations = {
  holder: Slot,
  mine: Schema.Struct({ who: Schema.String }),
  free: Schema.Struct({ room: Schema.String }),
};
/** Both maintainers added one question. */
export const changedReservations = { ...reservations, waiting: Slot };

export { questions as inbox } from "../../study/inbox/rival/inbox.ts";

const One = Schema.Struct({ id: Schema.Number });
export const outline = {
  item: One,
  children: Schema.Struct({ under: Schema.NullOr(Schema.Number) }),
  path: One,
  outline: Schema.Void,
};
