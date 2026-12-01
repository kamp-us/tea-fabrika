import { expect, it } from "@effect/vitest";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Layer, Result, Schema } from "effect";
import { changeId, failureWord, path, withMost } from "../CodeHost.test-support.ts";
import { ChangeRequest, CodeHost, Read } from "../index.ts";
import { OnePull, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf } from "./Grants.test-support.ts";

const ask = <A>(read: Read.Read<A>) =>
  CodeHost.CodeHost.use((host) => host.get(read)).pipe(
    Effect.result,
    Effect.map((answer) => (Result.isFailure(answer) ? failureWord(answer.failure) : "answers")),
  );

it.effect("scenario: unwired GitHub reviews and checks refuse without a request and respect the read grant", () =>
  Effect.gen(function* () {
    const repository = path("owner/repository");
    const id = changeId(repository, 1);
    const commit = Schema.decodeSync(ChangeRequest.Draft.fields.newest)("a".repeat(40));
    const expiry = DateTime.addDuration(yield* DateTime.now, "1 minute");
    const reader = yield* grantOf(repository, ["read"], expiry);
    const wrongRepository = yield* grantOf(path("owner/other"), ["read"], expiry);
    const wrongAction = yield* grantOf(repository, ["push"], expiry);
    const settings = withMost(1);
    const fake = recorded(GitHubTest.layer([GitHubTest.refuse(OnePull, { status: 404, message: "Not Found" })]));
    for (const [layer, reason] of [
      [CodeHostGitHub.layer(settings), "denied"],
      [CodeHostGitHub.granted(reader, settings), "denied"],
      [CodeHostGitHub.granted(wrongRepository, settings), "grant"],
      [CodeHostGitHub.granted(wrongAction, settings), "grant"],
    ] as const) {
      yield* Effect.gen(function* () {
        expect(yield* ask(Read.Read.reviews(id))).toBe(`HostRefused ${reason}`);
        expect(yield* ask(Read.Read.checks(repository, commit))).toBe(`HostRefused ${reason}`);
        expect(yield* sent).toEqual([]);
      }).pipe(Effect.provide(layer.pipe(Layer.provideMerge(fake))));
    }
  }),
);
