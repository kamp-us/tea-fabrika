// Ticket 4204: what this project's programs refuse before they open. The refusals of an installed run are in Programs.integration.test.ts.
import { expect, it } from "@effect/vitest";
import { Build } from "@kalfa/ci";
import { RepositoryPath } from "@kalfa/codehost";
import { Arbitrary, Effect, Schema } from "effect";

import { programs } from "./Programs.ts";

// `ci` keeps the repository it works on by this name. A path it refused would stop a project whose setup was already saved.
it.effect.prop(
  "every repository a project can be set up with is one that ci can keep",
  { path: Arbitrary.schema(RepositoryPath.RepositoryPath) },
  ({ path }) =>
    Effect.gen(function* () {
      expect(yield* Schema.decodeUnknownEffect(Build.Repository)(path)).toBe(path);
    }),
);

// Fixed: a checkout holds no packs, so it is the one kalfa here without the program. Nothing is read before that is known.
it.effect("a kalfa whose pack has no ci says what to install", () =>
  Effect.gen(function* () {
    const unread = new Proxy({} as Parameters<typeof programs.install>[0], {
      get: (_, name) => {
        throw new Error("the place was read: " + String(name));
      },
    });
    const error = yield* Effect.flip(programs.install(unread, {} as never));
    expect(error).toMatchObject({
      _tag: "ProjectRefused",
      reason: "The Fabrika pack in this kalfa has no ci program. Install a kalfa that has one.",
    });
  }).pipe(Effect.scoped),
);
