import * as GitHub from "@kalfa/github";
import { DateTime, Effect, Option } from "effect";

import type { AccessGrant } from "../AccessGrant.ts";
import type { RepositoryVariables } from "../CodeHost.ts";
import { HostRefused, HostUnreadable } from "../Errors.ts";
import { type ClientFailure, readError, split, writeError } from "./Client.ts";
import {
  CreateRepositoryVariable,
  GetRepositoryVariable,
  UpdateRepositoryVariable,
} from "./Routes.ts";

export const scoped = (
  grant: AccessGrant,
  github: GitHub.GitHub["Service"],
): RepositoryVariables["Service"] => {
  const options = { token: grant.secret };
  const send = <A, E>(
    repository: AccessGrant["given"]["repository"],
    call: Effect.Effect<A, ClientFailure, GitHub.GitHub>,
    failed: (failure: ClientFailure) => E,
  ) =>
    Effect.gen(function* () {
      const refusal = grant.refusal(repository, "putRepositoryVariable", yield* DateTime.now);
      if (Option.isSome(refusal)) {
        return yield* new HostRefused({ reason: refusal.value });
      }
      return yield* call.pipe(
        Effect.mapError(failed),
        Effect.provideService(GitHub.GitHub, github),
      );
    });

  return {
    read: ({ repository, name }) =>
      send(
        repository,
        GitHub.call(
          GetRepositoryVariable,
          { params: { ...split(repository), name } },
          options,
        ).pipe(
          Effect.asSome,
          Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
            reason.status === 404 ? Effect.succeedNone : Effect.fail(error),
          ),
        ),
        readError,
      ).pipe(
        Effect.flatMap((found) =>
          Option.isNone(found)
            ? Effect.succeedNone
            : found.value.name === name
              ? Effect.succeedSome(found.value.value)
              : Effect.fail(new HostUnreadable({})),
        ),
      ),
    create: ({ repository, name }, value) =>
      send(
        repository,
        GitHub.call(
          CreateRepositoryVariable,
          { params: split(repository), payload: { name, value } },
          options,
        ),
        writeError,
      ),
    update: ({ repository, name }, value) =>
      send(
        repository,
        GitHub.call(
          UpdateRepositoryVariable,
          { params: { ...split(repository), name }, payload: { value } },
          options,
        ),
        writeError,
      ),
  };
};
