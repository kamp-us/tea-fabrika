// R8: the hacker's program runs as written. The program is in `Hacker.test-support.ts`, which imports `effect`, `effect/http` and `@kalfa/program` and
// nothing else. The HTTP client is a stand-in that answers with the JSON GitHub's users API returned for `octocat`, saved from a real response.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestConsole } from "effect/testing";

import { lookUp } from "./Hacker.test-support.ts";

/** What GitHub's users API answered for `octocat`, saved from a real response. */
const octocat = {
  login: "octocat",
  id: 583231,
  node_id: "MDQ6VXNlcjU4MzIzMQ==",
  avatar_url: "https://avatars.githubusercontent.com/u/583231?v=4",
  gravatar_id: "",
  url: "https://api.github.com/users/octocat",
  html_url: "https://github.com/octocat",
  followers_url: "https://api.github.com/users/octocat/followers",
  following_url: "https://api.github.com/users/octocat/following{/other_user}",
  gists_url: "https://api.github.com/users/octocat/gists{/gist_id}",
  starred_url: "https://api.github.com/users/octocat/starred{/owner}{/repo}",
  subscriptions_url: "https://api.github.com/users/octocat/subscriptions",
  organizations_url: "https://api.github.com/users/octocat/orgs",
  repos_url: "https://api.github.com/users/octocat/repos",
  events_url: "https://api.github.com/users/octocat/events{/privacy}",
  received_events_url: "https://api.github.com/users/octocat/received_events",
  type: "User",
  user_view_type: "public",
  site_admin: false,
  name: "The Octocat",
  company: "@github",
  blog: "https://github.blog",
  location: "San Francisco",
  email: null,
  hireable: null,
  bio: null,
  twitter_username: null,
  public_repos: 8,
  public_gists: 8,
  followers: 25412,
  following: 9,
  created_at: "2011-01-25T18:44:36Z",
  updated_at: "2026-11-22T12:47:20Z",
};

/** A client that answers every request with the canned user, and notes each address it was asked for. */
const standIn = (asked: Array<string>) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        asked.push(request.url);

        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(octocat), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }),
    ),
  );

// R8. Plant: export `Journal` from a subpath only, and the import line of the program's file is red; add a fourth import to the program's file, and the
// imports line is red; add a second `Effect.provide(Journal.layerMemory)`, and the provide line is red; log nothing, and the logged line is red.
it.effect(
  "R8 vector: the hacker's program runs as written, logging the answer once for each message, and its file imports only effect, effect/http and the package and gives the journal on one line",
  () => {
    // vector: the JSON GitHub's users API returned for octocat, saved from a real response; the program is the ticket's example and takes no draw.
    const asked: Array<string> = [];
    const text = readFileSync(join(import.meta.dirname, "Hacker.test-support.ts"), "utf8");
    const imported = [...text.matchAll(/^import .* from "([^"]+)";$/gm)].map((found) => found[1]);

    return Effect.gen(function* () {
      yield* lookUp(["octocat", "octocat", "octocat"]).pipe(Effect.provide(standIn(asked)));

      const lines = yield* TestConsole.logLines;

      expect(asked, "one request for each message").toEqual(
        Array.from({ length: 3 }, () => "https://api.github.com/users/octocat"),
      );
      expect(lines, "the answer, logged once for each message").toEqual([
        octocat,
        octocat,
        octocat,
      ]);
      expect(imported.toSorted(), "imports from these three modules and no other").toEqual([
        "@kalfa/program",
        "effect",
        "effect/http",
      ]);
      expect(
        text.split("Effect.provide(Journal.layerMemory)").length - 1,
        "one line gives it the journal",
      ).toBe(1);
    });
  },
);
