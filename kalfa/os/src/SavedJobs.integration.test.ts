// Ticket 4298 on the real host: a job that the project itself started, in a kalfa that leaves its program out.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Arbitrary, Context, Effect, Option, Schema } from "effect";

import { allowed, fileOf, installation, started, target } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { version } from "./Pack.test-support.ts";
import { depth } from "./Tree.test-support.ts";

// Plants: stop the open for a program without a version that is not here; close its job.
it.live.prop(
  "SJ3 property: a job whose program this kalfa leaves out waits, the project opens, and the program goes on under the same id once it is back, with a version or without one",
  { versioned: Arbitrary.schema(Schema.Boolean), opens: Arbitrary.schema(Schema.Literals([1, 2])) },
  ({ versioned, opens }) =>
    Effect.gen(function* () {
      const options = installation(yield* fileOf, () => Effect.void);
      const [program] = options.programs;
      const own = versioned ? { version: version(1) } : {};
      const versions = new Map(versioned ? [[program, version(1)] as const] : []);
      const none = () => Effect.succeed(Context.empty());
      const there = openWith({ ...options, versions }, none);
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* there;
          return started(yield* p.start(target, { name: target.name, program, ...own }));
        }),
      );
      for (let n = 0; n < opens; n++)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* openWith({ ...options, programs: [] }, none);
            expect(p.unreadable).toEqual([]);
          }),
        );
      const again = yield* Effect.scoped(Effect.flatMap(there, (p) => p.whereis(target.name)));
      expect(Option.getOrUndefined(again)?.id).toBe(first.id);
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);
