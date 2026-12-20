import assert from "node:assert/strict";

import { BuildHost } from "@kalfa/ci";
import * as GitHubCI from "@kalfa/ci/github";
import * as GitHubHost from "@kalfa/codehost/github";
import * as MemoryHost from "@kalfa/codehost/memory";
import { Effect, Layer } from "effect";

import { change, ciOptions, fakeGitHub, seeded, settings } from "./fixtures.ts";
import { readReviews } from "./reviews.ts";

const reviews = readReviews(change.id);
const memory = MemoryHost.layer(seeded, settings);
const github = Layer.merge(GitHubHost.layer(settings), GitHubCI.layer(ciOptions)).pipe(
  Layer.provide(fakeGitHub),
);

const fromMemory = await Effect.runPromise(Effect.provide(reviews, memory));
const holdsCommit = BuildHost.BuildHost.use((host) => host.holds(change.newest));
const [fromGitHub, held] = await Effect.runPromise(
  Effect.all([reviews, holdsCommit]).pipe(Effect.provide(github)),
);

assert.deepEqual(fromGitHub, fromMemory);
assert.deepEqual(
  fromGitHub.reviews.map((review) => review._tag),
  ["Approve"],
);
assert.equal(held, true);
console.log("Same review from both hosts. CI found the reviewed commit.");
