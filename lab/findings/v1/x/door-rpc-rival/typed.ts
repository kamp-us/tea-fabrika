/**
 * What an author of the rival writes when a caller wants upstream's TYPED client. `Machine.make` forgets the types of
 * its inputs, answers and failures, so the group is written by hand, a second time beside the program.
 */
import { Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Closed, NotHeld, NotYours, Taken } from "../../study/reservations/rival/reservations.ts";
import * as Questions from "./questions.ts";
import { FromProcess } from "./serve.ts";

const Slot = Schema.Struct({ room: Schema.String, hour: Schema.Number });
const Hold = Schema.Struct({ room: Schema.String, hour: Schema.Number, who: Schema.String });

export const Typed = RpcGroup.make(
  Rpc.make("claim", { payload: Hold, success: Hold, error: Schema.Union([Taken, Closed]) }),
  Rpc.make("cancel", { payload: Hold, success: Slot, error: Schema.Union([NotHeld, NotYours]) }),
  Rpc.make("read:holder", {
    payload: Questions.reservations.holder,
    success: Schema.NullOr(Schema.String),
  }),
  Rpc.make("read:mine", { payload: Questions.reservations.mine, success: Schema.Array(Slot) }),
  Rpc.make("read:free", {
    payload: Questions.reservations.free,
    success: Schema.Array(Schema.Number),
  }),
).middleware(FromProcess);
