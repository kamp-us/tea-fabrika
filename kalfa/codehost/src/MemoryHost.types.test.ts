import { expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { Effect, Option, type Stream } from "effect";

import type * as ChangeRequest from "./ChangeRequest.ts";
import type { CheckSet } from "./Check.ts";
import type { ReadError } from "./Errors.ts";
import type * as Root from "./index.ts";
import { type MemoryHost, watch } from "./MemoryHost.ts";
import { Read, type Reads } from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import type { ReviewList } from "./Review.ts";

const watchTypes = (
  id: ChangeRequest.ChangeRequestId,
  repository: RepositoryPath,
  filter: ChangeRequest.Filter,
  commit: CommitId,
) => {
  expectTypeOf(watch(Read.changeRequest(id))).toEqualTypeOf<
    Stream.Stream<Option.Option<ChangeRequest.ChangeRequest>, ReadError, MemoryHost>
  >();
  expectTypeOf(watch(Read.changeRequests(repository, filter))).toEqualTypeOf<
    Stream.Stream<ReadonlyArray<ChangeRequest.ChangeRequest>, ReadError, MemoryHost>
  >();
  expectTypeOf(watch(Read.reviews(id))).toEqualTypeOf<
    Stream.Stream<ReviewList, ReadError, MemoryHost>
  >();
  expectTypeOf(watch(Read.checks(repository, commit))).toEqualTypeOf<
    Stream.Stream<CheckSet, ReadError, MemoryHost>
  >();
  const name: Read<CheckSet>["name"] = "checks";
  const forged = {
    name,
    attributes: {},
    from: (_reads: Reads) => Effect.succeed(Option.none<ChangeRequest.ChangeRequest>()),
  };
  // @ts-expect-error the argument must be a nominal Read
  const notARead = watch(forged);
  // @ts-expect-error a check read cannot answer a request
  const wrongAnswer = watch<ReviewList>(Read.checks(repository, commit));
  return [notARead, wrongAnswer];
};

it("CW1 type: memory watch preserves the exact answer and error of each nominal read", () => {
  expectTypeOf(watchTypes).toBeFunction();
});

it("CW7 type: the root CodeHost service remains get-only", () => {
  expectTypeOf<keyof Root.CodeHost.CodeHost["Service"]>().toEqualTypeOf<"get">();
  expectTypeOf<typeof Root>().not.toHaveProperty("watch");
  expectTypeOf<typeof Root.CodeHost>().not.toHaveProperty("watch");
});
