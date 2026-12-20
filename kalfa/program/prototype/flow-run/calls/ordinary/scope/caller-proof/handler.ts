// The experimental collector can return one request at a time.
import { Effect } from "effect";

import { onReady } from "../native/effect/handlers.ts";
import { after, before, watchPushes } from "./declaration.ts";

function collect(request: number) {
  return [
    Effect.runSync(before.collect(watchPushes({ request }))),
    Effect.runSync(after.collect(watchPushes({ request }))),
    Effect.runSync(after.collect(onReady({ request }))),
  ];
}

console.log(JSON.stringify(collect(41)));
