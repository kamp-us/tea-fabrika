import assert from "node:assert/strict";

import * as GitHubCI from "@kalfa/ci/github";
import { ChangeRequest, Review, Settings } from "@kalfa/codehost";
import * as MemoryHost from "@kalfa/codehost/memory";
import type * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Effect, Layer, Result, Schema } from "effect";

export const settings = { most: Settings.Most.make(100) };
export const change = Schema.decodeSync(ChangeRequest.Open)({
  _tag: "Open",
  id: { repository: "example/board", number: 41 },
  source: { repository: "example/board", name: "fix" },
  target: "main",
  newest: "a".repeat(40),
  title: "Fix a typo",
  description: "",
  author: { _tag: "Ghost" },
});

const approval = Schema.decodeSync(Review.Approve)({
  _tag: "Approve",
  reviewer: { id: 7, name: "reviewer" },
  commit: change.newest,
});
const host = Result.getOrThrow(MemoryHost.add(MemoryHost.empty, change));
export const seeded = Result.getOrThrow(MemoryHost.addReview(host, change.id, approval));

export const ciOptions = {
  repository: new GitHubCI.Repository({ owner: "example", name: "board" }),
  settings: {
    workflow: GitHubCI.Settings.Workflow.make("check.yaml"),
    branchPrefix: GitHubCI.Branch.BranchPrefix.make("kalfa-ci"),
    pageSize: GitHubCI.Settings.PageSize.make(100),
    lookback: GitHubCI.Settings.Lookback.make("6 hours"),
  },
};

const decisions = new Map([
  ["/repos/example/board/pulls/41/reviews", "APPROVED"],
  ["/repos/example/board/pulls/42/reviews", "CHANGES_REQUESTED"],
]);

const answers: GitHubTest.Answer[] = [
  {
    route: "GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews",
    reply: ({ path }: GitHub.Request) => {
      const state = decisions.get(path);
      assert.ok(state, `Unexpected reviews request for ${path}`);
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify([
          { state, user: { id: 7, login: "reviewer" }, commit_id: change.newest },
        ]),
      };
    },
  },
  GitHubTest.answer(GitHubCI.Routes.GetCommit, ({ params }) => {
    assert.equal(params.ref, change.newest);
    return { sha: String(change.newest) };
  }),
];

// Build a fresh fake when a scope acquires the layer.
export const fakeGitHub = Layer.unwrap(Effect.sync(() => GitHubTest.layer(answers)));
