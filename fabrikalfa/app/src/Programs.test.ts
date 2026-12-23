// Tickets 4204 and 4206: what this project's programs refuse before they open, and the rules they bring. The refusals of an installed run are in Programs.integration.test.ts.
import { expect, it } from "@effect/vitest";
import { Build } from "@kalfa/ci";
import { RepositoryPath } from "@kalfa/codehost";
import { Arbitrary, Effect, Schema } from "effect";

import { programs } from "./Programs.ts";
import { TicketAdmission } from "./Tracker.ts";

// `ci` keeps the repository it works on by this name. A path it refused would stop a project whose setup was already saved.
it.effect.prop(
  "every repository a project can be set up with is one that ci can keep",
  { path: Arbitrary.schema(RepositoryPath.RepositoryPath) },
  ({ path }) =>
    Effect.gen(function* () {
      expect(yield* Schema.decodeUnknownEffect(Build.Repository)(path)).toBe(path);
    }),
);

// Fixed: there is one such value, the one the built command gets.
it("H4 pinned: the project's own programs bring the rule that keeps every other writer out of the tickets", () => {
  expect(
    programs.hosts.flatMap(({ admissions }) => admissions.map(({ tag }) => tag.key)),
  ).toContain(TicketAdmission.key);
});

// Fixed: a checkout holds no packs, so it is the one kalfa here without the programs. Nothing is read before that is known.
it.effect("a kalfa whose pack lacks a program says what to install", () =>
  Effect.gen(function* () {
    type Install = (typeof programs.hosts)[number]["install"];
    const unread = new Proxy({} as Parameters<Install>[0], {
      get: (_, name) => {
        throw new Error("the place was read: " + String(name));
      },
    });
    const said = yield* Effect.forEach(programs.hosts, ({ install }) =>
      Effect.flip(install(unread, {} as never)),
    );
    expect(said).toMatchObject(
      ["ci", "file_ticket"].map((name) => ({
        _tag: "ProjectRefused",
        reason: `The Fabrika pack in this kalfa has no ${name} program. Install a kalfa that has one.`,
      })),
    );
  }).pipe(Effect.scoped),
);
