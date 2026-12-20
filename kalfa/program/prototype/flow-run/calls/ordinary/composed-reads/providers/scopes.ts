import assert from "node:assert/strict";

import { ChangeRequest } from "@kalfa/codehost";
import * as GitHubHost from "@kalfa/codehost/github";
import { Effect, Layer, Schema } from "effect";

import { change, fakeGitHub, settings } from "./fixtures.ts";
import { readReviews } from "./reviews.ts";

let acquisitions = 0;
const counted = Layer.tap(fakeGitHub, () =>
  Effect.sync(() => {
    acquisitions += 1;
  }),
);
const project = GitHubHost.layer(settings).pipe(Layer.provide(counted));

const first = readReviews(change.id);
const second = readReviews(
  Schema.decodeSync(ChangeRequest.ChangeRequestId)({
    repository: change.id.repository,
    number: 42,
  }),
);

// One scope provides the project to both concurrent reads.
const both = Effect.all([first, second], { concurrency: 2 });
const together = await Effect.runPromise(Effect.provide(both, project));
assert.equal(acquisitions, 1);
assert.deepEqual(
  together.map((list) => list.reviews.map((r) => r._tag)),
  [["Approve"], ["AskForChanges"]],
);

// Each start builds its own scope, even with the same layer value.
acquisitions = 0;
const separate = await Promise.all([
  Effect.runPromise(Effect.provide(first, project)),
  Effect.runPromise(Effect.provide(second, project)),
]);
assert.equal(acquisitions, 2);
assert.deepEqual(separate, together);
console.log("GitHub acquisitions for two reads: 1 together, 2 in separate starts.");
