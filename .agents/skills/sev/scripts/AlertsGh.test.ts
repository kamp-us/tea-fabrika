// Today's lead tooling. How AlertsGh reads GitHub's REST list of issues; nothing here starts gh. The
// rows carry the title the full run's report writes (`.github/ci/scheduled.mjs`), one other title
// that carries the same label, and a pull request, which GitHub's REST list of issues holds too.
import { NodeServices } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Effect, FileSystem, Path } from "effect";
import { Alerts } from "./Alerts.ts";
import * as AlertsGh from "./AlertsGh.ts";
import * as RestTest from "./RestTest.ts";

const listed = JSON.stringify([
  { number: 1301, title: "CI speed: a stage is over its goal", created_at: "2026-11-14T20:00:00Z", labels: [] },
  {
    number: 1302,
    title: "A pull request that carries the label",
    created_at: "2026-11-14T21:00:00Z",
    pull_request: { url: "https://api.github.com/repos/kamp-us/tea-fabrika/pulls/1302" },
  },
  { number: 1300, title: "Scheduled CI is red on main", created_at: "2026-11-14T18:00:00Z" },
]);

describe("alertsIn", () => {
  it.effect("format: it reads GitHub's REST rows as alerts, and leaves out a pull request", () =>
    Effect.gen(function* () {
      expect(yield* AlertsGh.alertsIn(listed)).toEqual([
        { number: 1301, title: "CI speed: a stage is over its goal", since: "2026-11-14T20:00:00Z" },
        { number: 1300, title: "Scheduled CI is red on main", since: "2026-11-14T18:00:00Z" },
      ]);
    }),
  );

  it.effect("format: it reads an empty page as no open issue", () =>
    Effect.gen(function* () {
      expect(yield* AlertsGh.alertsIn("[]")).toEqual([]);
    }),
  );

  it.effect("format: it fails on a shape it does not read", () =>
    Effect.gen(function* () {
      expect((yield* Effect.flip(AlertsGh.alertsIn('[{"number":"one"}]')))._tag).toBe("SchemaError");
    }),
  );
});

describe("LABEL", () => {
  it.effect("pinned: it is the label the full run's report writes on its issue, read from its own source", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = path.resolve(import.meta.dirname, "..", "..", "..", "..");
      const scheduled = yield* fs.readFileString(path.join(root, ".github", "ci", "scheduled.mjs"));
      expect(scheduled).toContain(`export const LABEL = "${AlertsGh.LABEL}";`);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("layer", () => {
  it.effect(
    "scenario: it asks GitHub's REST list of open ci-scheduled issues, never GraphQL, and answers oldest first",
    () =>
      Effect.gen(function* () {
        const world = RestTest.world([
          {
            number: 1301,
            title: "CI speed: a stage is over its goal",
            labels: ["ci-scheduled"],
            state: "open",
            created_at: "b",
          },
          {
            number: 1300,
            title: "Scheduled CI is red on main",
            labels: ["ci-scheduled"],
            state: "open",
            created_at: "a",
          },
          {
            number: 1299,
            title: "Scheduled CI is red on main",
            labels: ["ci-scheduled"],
            state: "closed",
            created_at: "z",
          },
          { number: 1298, title: "Another label", labels: ["sev-log"], state: "open", created_at: "y" },
        ]);

        const open = yield* Effect.flatMap(Alerts, (a) => a.open).pipe(
          Effect.provide(AlertsGh.layer("kamp-us/tea-fabrika")),
          Effect.provide(RestTest.layer(world)),
        );

        expect(Arr.map(open, (a) => a.number)).toEqual([1300, 1301]);
        expect(world.calls).toEqual([
          "GET repos/kamp-us/tea-fabrika/issues?labels=ci-scheduled&state=open&per_page=100&page=1",
        ]);
      }),
  );

  it.effect("scenario: a refusal from GitHub fails as AlertsError with GitHub's reason", () =>
    Effect.gen(function* () {
      const world = RestTest.world();
      world.failing.add("GET");

      const failed = yield* Effect.flip(
        Effect.flatMap(Alerts, (a) => a.open).pipe(
          Effect.provide(AlertsGh.layer("kamp-us/tea-fabrika")),
          Effect.provide(RestTest.layer(world)),
        ),
      );

      expect(failed._tag).toBe("AlertsError");
      expect(failed.reason).toContain("HTTP 502");
    }),
  );
});
