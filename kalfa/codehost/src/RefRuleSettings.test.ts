// The setting a project writes its ref rules in, and the rule it makes (ticket 4192). F1 and F2 in `fabrikalfa/app` read whole files with it.
import { expect, it } from "@effect/vitest";
import { SettingGroup } from "@kalfa/config";
import { Arbitrary, ConfigProvider, Effect, Exit, FileSystem, Layer, Option, Path } from "effect";

import * as Check from "./Check.ts";
import { accountId, between } from "./CodeHost.test-support.ts";
import * as RefRuleSettings from "./RefRuleSettings.ts";

const group = SettingGroup.make("demo", RefRuleSettings.rules);
const table = (id: number) => `[codehost.rules.main]\nqualified = [${id}]\nneeds = []\n`;
const started = (repo: string, user = "", env: Record<string, string> = {}) =>
  Effect.exit(
    group.pipe(
      Effect.provide(
        SettingGroup.layer(group, { version: "1.0.0", repo: "/repo" }).pipe(
          Layer.provide([
            FileSystem.layerNoop({
              readFileString: (path) => Effect.succeed(path.startsWith("/repo/") ? repo : user),
            }),
            Path.layer,
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: "/home", ...env } })),
          ]),
        ),
      ),
    ),
  );

// Plants: drop the files mark, then the file-only mark.
it.effect.prop(
  "R1: the rules come from the project's reviewed file alone, and a personal file or a variable that names them stops the start",
  { id: between(1, 1_000), other: between(1, 1_000) },
  ({ id, other }) =>
    Effect.gen(function* () {
      const read = yield* started(table(id));
      expect(Exit.isSuccess(read) ? read.value.rules : undefined).toEqual({
        main: { qualified: [id], needs: [] },
      });
      const reasonOf = <A>(exit: Exit.Exit<A, SettingGroup.SettingsError>) =>
        Option.getOrUndefined(Exit.findErrorOption(exit))?.message;
      expect(reasonOf(yield* started(table(id), table(other)))).toContain("codehost.rules");
      expect(reasonOf(yield* started(table(id), "", { DEMO_CODEHOST_RULES: "{}" }))).toContain(
        "codehost.rules",
      );
      expect(reasonOf(yield* started("")), "it has no default").toContain("codehost.rules");
    }),
  { arbitrary: { runs: 20 } },
);

// Plants: let any account count; leave out the branch's own needs.
it.prop(
  "R2: a branch's rule holds the checks, one listed person's review of the CI paths, then the branch's own needs",
  {
    ids: Arbitrary.array(between(1, 1_000), { minLength: 1, maxLength: 3 }),
    adds: between(0, 2),
  },
  ({ ids, adds }) => {
    const [first, ...rest] = ids.map(accountId);
    const needs = Array.from({ length: adds }, (_each, n) => ({
      paths: [`docs/${n}/**`] as const,
      approvals: n,
      from: "any" as const,
      person: false,
    }));
    const checks = [Check.CheckName.make("lint")];
    expect(
      RefRuleSettings.toRule(
        { qualified: [first!, ...rest], needs },
        { checks, ci: [".github/**"] },
      ),
    ).toEqual({
      checks,
      needs: [{ paths: [".github/**"], approvals: 1, from: ids, person: true }, ...needs],
    });
  },
  { arbitrary: { runs: 50 } },
);
