// L14 of the Records service (ticket 2268, .kalfa/quests/records-service-2268-PLAN.md): the service on this repo, read
// from the real files on Node. It reads the whole `.kalfa/` folder, so it is a repo test, and `pnpm check` runs it.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ConfigProvider, Effect, Layer, Option } from "effect";

import { type Record, Records } from "./Records.ts";

const repo = join(import.meta.dirname, "../../..");

const layer = Records.layer({ version: "0.0.0", repo }).pipe(
  Layer.provide(
    Layer.mergeAll(
      NodeServices.layer,
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ KALFA_HOME: join(repo, ".kalfa", "no-home") }),
      ),
    ),
  ),
);

// Plant: stop the heading search at the body's first part, so a quest's header lines hide its heading.
it.effect(
  "L14 scenario: on this repo, `kinds` gives the eight kinds, each lists at least one record, and three quests with header lines are summarized by their heading",
  () =>
    Effect.gen(function* () {
      const records = yield* Records;
      const kinds = yield* records.kinds;

      expect(kinds.map((kind) => kind.name)).toEqual([
        "decisions",
        "glossary",
        "guidelines",
        "patterns",
        "runbooks",
        "quests",
        "research",
        "retro",
      ]);

      // Each kind is listed once: the quests alone are some 12 MB of Markdown to read.
      const lists = new Map<string, ReadonlyArray<Record>>();

      for (const kind of kinds) {
        lists.set(kind.name, yield* records.list(kind.name));
        expect(lists.get(kind.name)?.length ?? 0, kind.name).toBeGreaterThan(0);
      }

      const quests = new Map(
        (lists.get("quests") ?? []).map((record) => [
          record.path,
          Option.getOrUndefined(record.summary),
        ]),
      );

      expect(quests.get(".kalfa/quests/2829-codehost-test-cleanups-PLAN.md")).toBe(
        "Plan: @kalfa/codehost, F7 over granted and one gitDataHost (ticket 2829, items 2 and 3)",
      );
      expect(quests.get(".kalfa/quests/accumulating-spread-PLAN.md")).toBe(
        "oxc/no-accumulating-spread is on as an error in next/ and our tooling, and its 11 hits are rewritten",
      );
      expect(quests.get(".kalfa/quests/ci-changed-PLAN.md")).toBe(
        "Plan: CI stops selecting every test for a lockfile, package.json or tsconfig change it can narrow (ticket 2457)",
      );
    }).pipe(Effect.provide(layer)),
);
