// Ticket 4204: a settings fault names the place it is in, and says what to do there. Every file here is in memory.
import { expect, it } from "@effect/vitest";
import { Setting, SettingGroup } from "@kalfa/config";
import { Arbitrary, ConfigProvider, Effect, FileSystem, Layer, Path, Schema } from "effect";

import { settingsRefused } from "./ProjectSetup.ts";

const group = SettingGroup.make(
  "kalfa",
  Setting.make("ci.look-every", Setting.DurationText).pipe(
    Setting.withDefault("1 second"),
    Setting.withDescription("How often a waiting check looks again."),
  ),
  Setting.make("ci.own", Schema.Boolean).pipe(
    Setting.withDefault(true),
    Setting.withDescription("A person's own choice."),
    Setting.files(["user"]),
  ),
);
/** The one file or variable at fault, and nothing anywhere else. */
const reasonOf = (at: Readonly<Record<string, string>>, variables: Record<string, string> = {}) =>
  group.pipe(
    Effect.provide(
      SettingGroup.layer(group, { version: "0.0.0", repo: "/project" }).pipe(
        Layer.provide(
          Layer.mergeAll(
            FileSystem.layerNoop({ readFileString: (path) => Effect.succeed(at[path] ?? "") }),
            Path.layer,
            ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", ...variables })),
          ),
        ),
      ),
    ),
    Effect.flip,
    Effect.map((error) => settingsRefused(error).reason),
  );
const own = "/project/.kalfa/kalfa.toml";
const personal = "/home/.kalfa/kalfa.toml";

it.effect.prop(
  "L20 property: a settings fault names its own file or variable, and only the project's own file is given to configure again",
  {
    word: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z]{1,8}$/u))),
    above: Arbitrary.schema(Schema.Literals([0, 1, 2])),
    fault: Arbitrary.schema(Schema.Literals(["value", "type", "syntax"])),
  },
  ({ word, above, fault }) =>
    Effect.gen(function* () {
      const line = {
        value: `look-every = "${word}"`,
        type: `look-every = ${word.length}`,
        syntax: `look-every = ${word} = 1`,
      }[fault];
      const text = "# a note\n".repeat(above) + "[ci]\n" + line + "\n";
      const at = `kalfa.toml, line ${above + 2}: `;

      const theirs = yield* reasonOf({ [personal]: text });
      expect(theirs.startsWith("~/.kalfa/" + at), theirs).toBe(true);
      expect(theirs).not.toContain("configure");
      expect(theirs).toMatch(/ Fix that file and run this again\.$/u);

      const project = yield* reasonOf({ [own]: text });
      expect(project.startsWith(at), project).toBe(true);
      expect(project).toMatch(
        / Fix the file and run: kalfa project configure start\.fab kalfa\.toml <commit> <sha256>$/u,
      );

      const variable = yield* reasonOf({}, { KALFA_CI_LOOK_EVERY: word });
      expect(variable).toContain("KALFA_CI_LOOK_EVERY");
      expect(variable).not.toMatch(/configure|\.toml/u);
      expect(variable).toMatch(/ Change or unset that variable and run this again\.$/u);

      // The project's file may name the person's file as the right place, and then it is that one it names.
      const moved = yield* reasonOf({ [own]: "[ci]\nown = false\n" });
      expect(moved.startsWith("kalfa.toml, line 2: "), moved).toBe(true);
      expect(moved).toContain("~/.kalfa/kalfa.toml");
      expect(moved).toMatch(/ kalfa project configure start\.fab kalfa\.toml <commit> <sha256>$/u);
    }),
);
