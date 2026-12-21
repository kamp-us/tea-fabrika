import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Duration, Effect, Fiber, Layer, Redacted, Result, Option } from "effect";
import { TestClock } from "effect/testing";

import { scene } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import { deleteBranchSuite, depth, target } from "../DeleteBranchTest.test-support.ts";
import { branchDeletion } from "./CodeHostGitHub.ts";
import { grantOf, GRANT_SECRET } from "./Grants.test-support.ts";

type Target = ReturnType<typeof target>;
const reply = (status: number, body = "") => ({ status, body, headers: {} });
const lost = (request: GitHub.Request, mayHaveApplied: boolean) =>
  new GitHub.GitHubError({
    operation: request.route,
    reason: new GitHub.Unavailable({ mayHaveApplied, cause: new Error("lost") }),
  });
const reader = (branch: string, sha: string) =>
  reply(200, JSON.stringify({ ref: "refs/heads/" + branch, object: { sha } }));
const writer = Effect.fnUntraced(function* (
  t: Target,
  send: GitHub.GitHub["Service"]["send"],
  grantFor = t.repository,
  action: "read" | "push" = "push",
) {
  yield* TestClock.setTime(0);
  const grant = yield* grantOf(grantFor, [action], DateTime.makeUnsafe(1000));
  return yield* CodeHost.DeleteBranchWriter.pipe(
    Effect.provide(branchDeletion(grant)),
    Effect.provideService(GitHub.GitHub, { send, poll: Duration.seconds(30) }),
  );
});

deleteBranchSuite(
  Effect.fnUntraced(function* (t, seed, trouble) {
    const refs = [...seed];
    const sent: string[] = [];
    const service = yield* writer(t, (request) =>
      Effect.gen(function* () {
        sent.push(request.method);
        const index = refs.findIndex(
          ([repository, branch]) =>
            repository === request.params.owner + "/" + request.params.repo &&
            request.params.ref === "heads/" + branch,
        );
        const held = refs[index];
        if (!held) return reply(404);
        if (request.method === "GET") return reader(held[1], held[2]);
        expect(request.method).toBe("DELETE");
        if (trouble === "refused") return reply(422);
        if (trouble !== "lost") refs.splice(index, 1);
        if (trouble !== "none") return yield* lost(request, true);
        return reply(204);
      }),
    );
    return {
      writer: service,
      refs: Effect.sync(() => {
        expect(sent).toEqual(
          seed.some(([r, b, id]) => r === t.repository && b === t.branch && id === t.expected)
            ? ["GET", "DELETE"]
            : ["GET"],
        );
        return refs;
      }),
    };
  }),
);

it.effect.prop(
  "D5 the push grant covers both calls and a move after GET can be deleted",
  { scene },
  ({ scene }) =>
    Effect.gen(function* () {
      const t = target(scene);
      const { repository, branch, expected, moved, write } = t;
      for (const variant of [
        "foreign",
        "action",
        "expired",
        "expires",
        "near",
        "sha",
        "race",
      ] as const) {
        const sent: GitHub.Request[] = [];
        let head = expected;
        const removed: string[] = [];
        const service = yield* writer(
          t,
          (request) =>
            Effect.gen(function* () {
              sent.push(request);
              if (request.method === "GET") {
                const answer = reader(
                  variant === "near" ? branch + "x" : branch,
                  variant === "sha" ? "bad" : head,
                );
                if (variant === "expires") yield* TestClock.setTime(1000);
                if (variant === "race") head = moved;
                return answer;
              }
              removed.push(head);
              return reply(204);
            }),
          variant === "foreign" ? t.other : repository,
          variant === "action" ? "read" : "push",
        );
        if (variant === "expired") yield* TestClock.setTime(1000);
        const refused = variant === "foreign" || variant === "action" || variant === "expired";
        if (variant === "race") yield* service.write(write);
        else
          expect(
            Option.getOrUndefined(Result.getFailure(yield* Effect.result(service.write(write)))),
            variant,
          ).toMatchObject(
            variant === "near" || variant === "sha"
              ? { _tag: "HostUnreadable" }
              : { _tag: "HostRefused", reason: variant.startsWith("expire") ? "expired" : "grant" },
          );
        expect(removed).toEqual(variant === "race" ? [moved] : []);
        const [owner, repo] = repository.split("/");
        const path =
          "/repos/" + encodeURIComponent(owner!) + "/" + encodeURIComponent(repo!) + "/git/";
        const ref = encodeURIComponent("heads/" + branch);
        expect(sent.map(({ method, path }) => [method, path])).toEqual(
          refused
            ? []
            : [
                ["GET", path + "ref/" + ref],
                ...(variant === "race" ? [["DELETE", path + "refs/" + ref]] : []),
              ],
        );
        for (const request of sent) {
          expect(request.auth).toEqual(GitHub.Auth.Token({ token: Redacted.make(GRANT_SECRET) }));
          expect(request.query).toEqual({});
          expect(request.body).toBeUndefined();
        }
      }
    }),
  depth,
);

it.effect.prop(
  "D6 only an empty 204 confirms the delete",
  { scene },
  ({ scene }) =>
    Effect.gen(function* () {
      const t = target(scene);
      for (const [status, body, tag] of [
        [200, "", "WriteMayHaveApplied"],
        [202, "{}", "WriteMayHaveApplied"],
        [204, "{}", "WriteMayHaveApplied"],
        [503, "", "WriteMayHaveApplied"],
        [0, "", "HostUnavailable"],
        [403, "", "HostRefused"],
      ] as const) {
        const sent: string[] = [];
        const service = yield* writer(t, (request) =>
          Effect.gen(function* () {
            sent.push(request.method);
            if (request.method === "GET") return reader(t.branch, t.expected);
            if (!status) return yield* lost(request, false);
            return reply(status, body);
          }),
        );
        expect(
          Option.getOrUndefined(Result.getFailure(yield* Effect.result(service.write(t.write))))
            ?._tag,
          String(status),
        ).toBe(tag);
        expect(sent).toEqual(["GET", "DELETE"]);
      }
    }),
  depth,
);

it.effect.prop(
  "D5 a rate limit ends either request even when the GitHub client can wait past grant expiry",
  { scene },
  ({ scene }) =>
    Effect.gen(function* () {
      const t = target(scene);
      for (const limited of ["GET", "DELETE"]) {
        yield* TestClock.setTime(0);
        const grant = yield* grantOf(t.repository, ["push"], DateTime.makeUnsafe(1000));
        const sent: string[] = [];
        const answer = (request: GitHub.Request) => {
          sent.push(request.method);
          if (
            request.method === limited &&
            sent.filter((method) => method === limited).length === 1
          )
            return { status: 429, headers: { "retry-after": "2" }, body: "" };
          return request.method === "GET" ? reader(t.branch, t.expected) : reply(204);
        };
        const fake = GitHubTest.layer(
          [
            { route: "GET /repos/{owner}/{repo}/git/ref/{ref}", reply: answer },
            { route: "DELETE /repos/{owner}/{repo}/git/refs/{ref}", reply: answer },
          ],
          { longestWait: "1 minute" },
        );
        const call = CodeHost.DeleteBranchWriter.use((writer) => writer.write(t.write)).pipe(
          Effect.provide(branchDeletion(grant).pipe(Layer.provide(fake))),
          Effect.result,
        );
        const pending = yield* Effect.forkChild(call);
        yield* TestClock.adjust("10 seconds");
        const result = yield* Fiber.join(pending);
        expect(sent).toEqual(limited === "GET" ? ["GET"] : ["GET", "DELETE"]);
        expect(Option.getOrUndefined(Result.getFailure(result))).toMatchObject({
          _tag: "HostUnavailable",
        });
      }
    }),
  depth,
);
