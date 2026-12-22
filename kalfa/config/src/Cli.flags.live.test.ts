// Ticket 1841, kalfa/config: V18 of the approved plan (.kalfa/quests/kalfa-config-live-PLAN.md), the window's flag. It
// reads `flags` from `@kalfa/config/Cli` (ticket 2055), so it lives beside the other flag laws; V1 to V17 are in
// SettingGroup.live.test.ts and draw the same groups, from SettingGroup.live.test-support.ts.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Option, Schema } from "effect";
import * as Command from "effect/cli/Command";
import * as CommandSpec from "effect/cli/CommandSpec";

import * as Cli from "./Cli.ts";
import { Setting } from "./index.ts";
import {
  declare,
  type Group,
  groupFrom,
  makeGroup,
  Shape,
  specsFrom,
} from "./SettingGroup.live.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };

/** What a command made with the group's flags lists, from Effect's own read of it. */
const listed = (group: Group) => {
  const command = Command.make("demo", { settings: Cli.flags(group) });
  const spec = Option.getOrThrow(CommandSpec.resolve(command, ["demo"], { builtIns: [] }));

  return spec.flags.map((flag) => ({ name: flag.name, description: flag.description }));
};

// Plant: add the setting to every group.
describe("V18 the window is a flag of a group that has a live setting", () => {
  it.prop(
    "a group with a live setting lists config.watch.debounce among its flags with a description, a group with none does not, and a group that declares the name itself throws at make",
    { shape: Shape },
    ({ shape }) => {
      const specs = specsFrom(shape);
      const mine = (group: Group) =>
        listed(group).find((flag) => flag.name === "config.watch.debounce");

      const watching = mine(groupFrom(shape.app, specs));
      expect(watching, "a live group lists the window").toBeDefined();
      expect(watching?.description ?? "").not.toBe("");

      expect(
        mine(
          groupFrom(
            shape.app,
            specs.map((spec) => ({ ...spec, live: false })),
          ),
        ),
        "a restart-only group does not",
      ).toBeUndefined();

      for (const live of [true, false]) {
        const own = Setting.make("config.watch.debounce", Schema.String).pipe(
          Setting.withDefault("1 second"),
          Setting.withDescription("My own."),
        );

        const made = () =>
          makeGroup(shape.app, [
            ...specs.map((spec) => declare(spec)),
            live ? Setting.live(own) : own,
          ]);

        expect(made).toThrow(/config\.watch\.debounce/u);
      }
    },
    check,
  );
});
