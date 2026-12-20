// These two calls must fail type checking. Neither adapter has received GitHub.GitHub.
import { BuildHost } from "@kalfa/ci";
import * as GitHubCI from "@kalfa/ci/github";
import * as GitHubHost from "@kalfa/codehost/github";
import { Effect } from "effect";

import { change, ciOptions, settings } from "./fixtures.ts";
import { readReviews } from "./reviews.ts";

const reviews = readReviews(change.id);
const holdsCommit = BuildHost.BuildHost.use((host) => host.holds(change.newest));

Effect.runPromise(Effect.provide(reviews, GitHubHost.layer(settings)));
Effect.runPromise(Effect.provide(holdsCommit, GitHubCI.layer(ciOptions)));
