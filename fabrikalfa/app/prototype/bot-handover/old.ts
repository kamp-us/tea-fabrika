import assert from "node:assert/strict";

import { ChangeRequest, ChangeRequests, Comment, Settings } from "@kalfa/codehost";
import * as CodeHostGitHub from "@kalfa/codehost/github";
import * as GitHubTest from "@kalfa/github/test";
import { Effect, Layer, Result, Schema } from "effect";

import {
  pull,
  GET_PULL_ROUTE,
  CLOSE_PULL_ROUTE,
  COMMENT_ROUTE,
} from "../../src/github-answers.test-support.ts";

const repository = "example/project";
const number = 7;
const id = Schema.decodeUnknownSync(ChangeRequest.ChangeRequestId)({ repository, number });
const fixture = { repository, number, source: "bot/t7", target: "main" };
const json = (body: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

type Case = "delayed PATCH" | "retry before PATCH arrives" | "lost note reply" | "outside close";
const trial = async (scenario: Case) => {
  let closed = scenario === "outside close";
  let pending = false;
  let patches = 0;
  let notes = 0;
  let calls: string[] = [];
  const read = () => (closed ? "Closed" : "Open");
  const host = GitHubTest.layer(
    [
      {
        route: GET_PULL_ROUTE,
        reply: () => {
          calls.push("GET");
          return json(pull({ ...fixture, state: read() }));
        },
      },
      {
        route: CLOSE_PULL_ROUTE,
        reply: () => {
          calls.push("PATCH");
          patches++;
          if (
            (scenario === "delayed PATCH" || scenario === "retry before PATCH arrives") &&
            patches === 1
          ) {
            pending = true;
            return json({ message: "reply lost" }, 502);
          }
          closed = true;
          return json(pull({ ...fixture, state: "Closed" }));
        },
      },
      {
        route: COMMENT_ROUTE,
        reply: () => {
          calls.push("POST note");
          notes++;
          if (scenario === "lost note reply" && notes === 1) {
            return json({ message: "reply lost" }, 502);
          }
          return json({ id: notes, html_url: "https://example.invalid/note" }, 201);
        },
      },
    ],
    { longestWait: "0 seconds" },
  );
  const adapter = CodeHostGitHub.layer({ most: Settings.Most.make(500) }).pipe(Layer.provide(host));
  const note = Schema.decodeUnknownSync(Comment.Text)("Close the superseded proposal");
  const ask = async () => {
    calls = [];
    const result = await Effect.runPromise(
      ChangeRequests.close(id, note).pipe(Effect.result, Effect.provide(adapter)),
    );
    return {
      result: Result.isSuccess(result) ? result.success._tag : result.failure._tag,
      calls,
      hostState: read(),
      patches,
      notes,
    };
  };
  const first = await ask();
  if (scenario === "delayed PATCH" || scenario === "retry before PATCH arrives") {
    assert.equal(first.result, "WriteMayHaveApplied");
    assert.equal(first.hostState, "Open");
    assert.equal(pending, true);
    // An independent read before the intentionally delayed host mutation.
    console.log("Delivery can read", read(), "while the first PATCH remains outstanding.");
    if (scenario === "delayed PATCH") {
      closed = true;
      pending = false;
    }
  }
  const second = await ask();
  assert.equal(second.result, "Closed");
  if (scenario === "delayed PATCH") {
    assert.deepEqual(first.calls, ["GET", "PATCH"]);
    assert.deepEqual(second.calls, ["GET", "POST note"]);
    assert.equal(notes, 1);
  } else if (scenario === "retry before PATCH arrives") {
    assert.deepEqual(first.calls, ["GET", "PATCH"]);
    assert.deepEqual(second.calls, ["GET", "PATCH", "POST note"]);
    assert.equal(notes, 1);
    assert.equal(patches, 2);
    assert.equal(pending, true);
    // A different actor's reopen does not cancel the accepted first PATCH.
    closed = false;
    assert.equal(read(), "Open");
    closed = true;
    pending = false;
    assert.equal(read(), "Closed");
    console.log(
      "Outside actor reopened the pull, then the original delayed PATCH closed it again. Notes posted",
      notes,
    );
  } else if (scenario === "lost note reply") {
    assert.equal(first.result, "WriteMayHaveApplied");
    assert.equal(first.hostState, "Closed");
    assert.equal(notes, 2);
    assert.deepEqual(second.calls, ["GET", "POST note"]);
  } else {
    assert.deepEqual(first.calls, ["GET", "POST note"]);
    assert.equal(patches, 0);
    assert.equal(notes, 2);
  }
  console.log(JSON.stringify({ scenario, first, second }));
};

for (const scenario of [
  "delayed PATCH",
  "retry before PATCH arrives",
  "lost note reply",
  "outside close",
] as const) {
  await trial(scenario);
}
