// LE13 (ticket 3197): every project of the low-end run has effect, @effect/vitest and @effect/platform-node at this
// folder's version, its name. A setup file, so it runs before each test file of each project, and a folder that
// installs another version fails all its files with the versions it found. This file sits in the folder, so it reaches
// the folder's copies with or without the resolver in vitest.config.ts; that the resolver moves a listed package's own
// imports here was shown once, by the stand-in proof in pull request 3236.
import { basename, join } from "node:path";

import platformNode from "@effect/platform-node/package.json" with { type: "json" };
import vitest from "@effect/vitest/package.json" with { type: "json" };
import effect from "effect/package.json" with { type: "json" };
import { expect } from "vitest";

const lowEnd = basename(join(import.meta.dirname, ".."));

expect({
  effect: effect.version,
  "@effect/vitest": vitest.version,
  "@effect/platform-node": platformNode.version,
}).toEqual({ effect: lowEnd, "@effect/vitest": lowEnd, "@effect/platform-node": lowEnd });
