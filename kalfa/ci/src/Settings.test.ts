// A7, the settings of `@kalfa/ci`: `ci.classes`, `ci.slots`, `ci.jobs` and `ci.conflicts`. Each value of the plan's class (a) is read by a group started on a repo file held in memory and
// comes back as it was written; each value of class (b) stops the start with the key it broke. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import type { SettingGroup } from "@kalfa/config";
import { Cause, Effect, Exit, Option, Result } from "effect";
import { SEED } from "./BuildHost.test-support.ts";
import {
  acceptedSettings,
  refusedSettings,
  settingsFrom,
  settingsTexture,
  started,
  toToml,
} from "./Settings.test-support.ts";
import * as Settings from "./Settings.ts";

/** The one error of a failed start, as the fields a person reads. */
const faultFrom = (exit: Exit.Exit<unknown, SettingGroup.SettingsError>) =>
  Exit.isFailure(exit)
    ? Result.match(Cause.findError(exit.cause), {
        onFailure: () => undefined,
        onSuccess: (error) => ({ tag: error._tag, reason: error.reason, fault: error.fault }),
      })
    : undefined;

const defaultFrom = (name: string): Option.Option<unknown> =>
  Settings.all.find((each) => each.name === name)?.default ?? Option.some("no such setting");

// A7. Plant: refuse a list of five classes (cap the classes at four) or four slots (cap the slots at three): (a) red; drop the distinct check on the classes: (b) red; drop it on the jobs: (b) red;
// let `ci.jobs` hold no counting job: (b) red; give `ci.jobs` a default: red; let a slot count or a conflict bound of 0, -1 or 1.5 through: (b) red; default `ci.slots` to 4: red; give a name
// the other first character's pattern: (b) red; leave a setting out of `all`: red.
it.effect.prop(
  "A7 settings: every setting of the plan's (a) is read back as written, every one of (b) stops the start with its key named, the defaults are the table's, and ci.jobs has none",
  { drawn: settingsTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      expect(Settings.all.map((each) => each.name).toSorted(), "the four settings, in the group").toEqual([
        "ci.classes",
        "ci.conflicts",
        "ci.jobs",
        "ci.slots",
      ]);

      for (const setting of Settings.all) {
        expect(setting.description.length, `${setting.name} has a description`).toBeGreaterThan(0);
      }

      expect(Option.getOrUndefined(defaultFrom("ci.classes")), "the default classes").toEqual([
        "fix",
        "main",
        "normal",
      ]);
      expect(Option.getOrUndefined(defaultFrom("ci.slots")), "the default slots").toBe(5);
      expect(Option.getOrUndefined(defaultFrom("ci.conflicts")), "the default conflicts").toBe(10);
      expect(Option.isNone(defaultFrom("ci.jobs")), "ci.jobs has no default").toBe(true);

      for (const accepted of acceptedSettings(drawn)) {
        const exit = yield* started(toToml(accepted.value));

        expect(Exit.isSuccess(exit), `${accepted.label} is taken`).toBe(true);
        expect(Exit.isSuccess(exit) ? exit.value : undefined, `${accepted.label} is read back as written`).toEqual(
          accepted.value,
        );
      }

      const base = settingsFrom(drawn);
      const defaults = yield* started(toToml({ jobs: base.jobs }));

      expect(
        Exit.isSuccess(defaults) ? defaults.value : undefined,
        "a file that sets the jobs only gets the defaults of the rest",
      ).toEqual({
        classes: ["fix", "main", "normal"],
        slots: 5,
        jobs: base.jobs,
        conflicts: 10,
      });

      const none = faultFrom(yield* started(toToml({})));

      expect(none?.reason, "a file with no jobs stops the start").toBe("missing");
      expect(none?.fault, "and names ci.jobs").toContain("ci.jobs");

      for (const refused of refusedSettings(drawn)) {
        const fault = faultFrom(yield* started(toToml(refused.settings)));

        expect(fault?.tag, `${refused.label} stops the start`).toBe("SettingsError");
        expect(fault?.reason, `${refused.label} is an invalid value`).toBe("invalid");
        expect(fault?.fault, `${refused.label} names ${refused.key}`).toContain(refused.key);
      }
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
