// Ticket 4204: what this project's programs refuse before they open. The refusals of an installed run are in Programs.integration.test.ts.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

// Fixed: a checkout holds no packs, so it is the one kalfa here without the program.
it.effect("a kalfa whose pack has no ci says what to install", () =>
  Effect.gen(function* () {
    const folder = yield* Effect.acquireRelease(
      Effect.promise(() => mkdtemp(join(tmpdir(), "programs-"))),
      (path) => Effect.promise(() => rm(path, { recursive: true })),
    );
    yield* Effect.promise(async () => {
      await mkdir(join(folder, ".kalfa"));
      await writeFile(join(folder, ".kalfa/kalfa.toml"), "[ci.jobs]\nlint = { counts = true }\n");
    });
    const unused = {} as never;
    const place = { settings: folder, git: folder, repository: unused, project: unused };
    const error = yield* Effect.flip(programs.install({ ...place, computer: unused }, unused));
    expect(error).toMatchObject({
      _tag: "ProjectRefused",
      reason: "The Fabrika pack in this kalfa has no ci program. Install a kalfa that has one.",
    });
  }).pipe(Effect.scoped),
);
