import { NodeRuntime } from "@effect/platform-node";
import { Door } from "@kalfa/kernel";
import { Console, Effect, Schema } from "effect";

import { SendDoor } from "./index.ts";
import { isolated, allowed, delivery, installation, started, target } from "./node.test-support.ts";
import { open } from "./node.ts";

if (import.meta.main) {
  Effect.gen(function* () {
    const file = yield* Schema.decodeUnknownEffect(Schema.NonEmptyString)(process.argv[2]);
    const options = installation(file, (call) =>
      Effect.andThen(Console.log(JSON.stringify(call)), Effect.never),
    );
    const host = yield* open(options);
    const { id } = started(
      yield* host.start(target, { name: target.name, program: options.programs[0] }),
    );
    yield* host.send({ name: target.name, id }, delivery("run"), 1);
    return yield* Effect.never;
  }).pipe(
    Effect.scoped,
    Effect.provideService(Door, allowed),
    Effect.provideService(SendDoor, isolated),
    NodeRuntime.runMain,
  );
}
