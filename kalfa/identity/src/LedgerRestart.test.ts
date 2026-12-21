// LG3, a restart: a new Membership over a new log on the same ledger holds the very project the first one holds, which is the project the door builds
// from the same values. It runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Context, Effect, Layer, Option } from "effect";
import { TestClock } from "effect/testing";

import { sceneTexture } from "./History.test-support.ts";
import { SEED } from "./Keys.test-support.ts";
import { heldOf, identityLedger, walksFor } from "./Ledger.test-support.ts";
import { linkTexture } from "./Links.test-support.ts";
import { Membership } from "./Membership.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import { MembershipLog } from "./MembershipLog.ts";
import type { Project } from "./Project.ts";

/** Everything a project holds, as one value a law compares. */
const whole = (project: Option.Option<Project>) =>
  Option.map(project, ({ id, humans, keys, invites, agents, links, revision }) => ({
    id,
    humans,
    keys,
    invites,
    agents,
    links,
    revision,
  }));

// LG3. Plant: the log reads after `after + 1`; the log answers from a list of its own, not the Ledger; the body drops `sentBy` (a `rotated` replays as
// `BadRow`).
it.effect.prop(
  "LG3 restart: on every walk, after each value is submitted through Membership over the log at its time and with its stamp, a new Membership over a new log on the same ledger holds the same project, keys, humans, invites, agents, links and revision, as the first and as the door",
  { scene: sceneTexture, draw: linkTexture },
  ({ scene, draw }) =>
    Effect.gen(function* () {
      for (const walk of walksFor(scene, draw)) {
        const ledger = yield* Layer.build(identityLedger());
        const newLog = Layer.build(
          MembershipLedger.layer.pipe(Layer.provide(Layer.succeedContext(ledger))),
        );
        const first = yield* Membership.make.pipe(
          Effect.provideService(MembershipLog, Context.get(yield* newLog, MembershipLog)),
        );

        for (const value of walk.values) {
          yield* TestClock.setTime(value.keptAt);
          if (value.sentBy?._tag === "hands") return expect.fail("a fresh stamp");
          yield* Effect.exit(first.submit(value.signed, value.sentBy));
        }

        const second = yield* Membership.make.pipe(
          Effect.provideService(MembershipLog, Context.get(yield* newLog, MembershipLog)),
        );
        const door = whole(heldOf(walk.values).project);

        expect(
          whole(yield* first.view),
          `${walk.name}: the first service holds the door's project`,
        ).toEqual(door);
        expect(
          whole(yield* second.view),
          `${walk.name}: a new service over a new log holds it too`,
        ).toEqual(door);
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: 5, seed: SEED }, timeout: 180_000 },
);
