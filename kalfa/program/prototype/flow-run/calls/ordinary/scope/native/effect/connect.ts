// Host for this example only. In the fixture the host supplies the running
// listener's public declaration and name. No real discovery or id pinning.
import { isDeepStrictEqual } from "node:util";

import { Process } from "@kalfa/program";
import { Effect, Layer, Schema } from "effect";

import { Ready, watchRequest } from "./declaration.ts";
import { Refused } from "./native.ts";

type Need = (typeof watchRequest.manifest)[number];
export type Offer = Omit<Need, "role">;
type Bindings = ReadonlyMap<
  string,
  {
    readonly name: typeof Process.Name.Type;
    readonly offers: readonly Offer[];
  }
>;

// Exact comparison covers just the example's fields. The two sides can have
// different local names. Only the operation and its wire contract must agree.
export const check = (manifest: readonly Need[] | undefined, bindings: Bindings) =>
  Effect.gen(function* () {
    if (!manifest) return yield* new Refused({ reason: "unknown requirements" });
    const targets = new Map<string, typeof Process.Name.Type>();
    for (const { role, ...need } of manifest) {
      const listener = bindings.get(role);
      if (!listener) return yield* new Refused({ reason: "missing listener" });
      if (!listener.offers.some((offer) => isDeepStrictEqual(offer, need))) {
        return yield* new Refused({ reason: "incompatible listener" });
      }
      targets.set(role, listener.name);
    }
    return targets;
  });

export const message = Schema.TaggedStruct("watch_reviews", { request: Schema.Int });

// Install a stateless mailer for one child start, after checking all its needs.
// The handler receives only the inputs and request makers in native.ts.
export const connect = (bindings: Bindings) =>
  Layer.effect(
    watchRequest.outbox,
    Effect.gen(function* () {
      const targets = yield* check(watchRequest.manifest, bindings);
      return watchRequest.outbox.of((mail) => {
        const target = targets.get(mail.role);
        if (
          !target ||
          !watchRequest.manifest.some(
            (need) =>
              need.role === mail.role &&
              need.operation === mail.operation &&
              need.protocol === mail.protocol,
          )
        )
          return Effect.fail(new Refused({ reason: "unbound operation" }));
        return Process.send(target, message.make(Schema.decodeUnknownSync(Ready)(mail.body)));
      });
    }),
  );
