// The local Worker receives only the two public membership changes and one proof.
import { Result, Schema } from "effect";

import { Kept, Presence, Project, Signed } from "./index.ts";

const Order = Schema.Struct({
  action: Schema.Literals(["buy", "return"]),
  goods: Schema.Struct({ name: Schema.String, count: Schema.Int }),
});
const Ask = Schema.Struct({
  first: Signed.Json,
  signed: Signed.Json,
  stream: Schema.String,
  id: Schema.String,
  assertion: Presence.Assertion,
  value: Order,
});
const policy = { origin: "https://pay.shop.example:8443", rpId: "shop.example" };

export default {
  async fetch(request: Request) {
    if (request.method === "GET") return new Response("ready");
    const { first, signed, stream, id, assertion, value } = Schema.decodeUnknownSync(Ask)(
      await request.json(),
    );
    const initial = Result.getOrThrow(Project.created(first));
    const project = Result.getOrThrow(initial.apply(new Kept.Kept({ signed, keptAt: 0 })));
    const check = (count: number) => {
      const order = { ...value, goods: { ...value.goods, count } };
      const message = Result.getOrThrow(Presence.message(policy, stream, id, Order, order));
      return Result.isSuccess(Presence.check(project, assertion, message));
    };
    return new Response([check(value.goods.count), check(value.goods.count + 1)].join(","));
  },
};
