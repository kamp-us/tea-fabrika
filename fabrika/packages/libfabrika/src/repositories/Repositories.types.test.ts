// T878, fabrika/, L13. The compiler checks the contract; the lead runs typecheck after build.
import { expectTypeOf, it } from "@effect/vitest";
import type * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type {
  Repositories,
  RepositoriesError,
  Repository,
  Source,
  SourceMetadata,
} from "./Repositories.ts";

const contract = (
  reader: Repository,
  source: Source,
  service: Context.Service.Shape<typeof Repositories>,
) => {
  expectTypeOf<ReturnType<typeof service.open>>().toEqualTypeOf<
    Effect.Effect<Repository, RepositoriesError>
  >();
  expectTypeOf<ReturnType<typeof reader.read>>().toEqualTypeOf<
    Effect.Effect<Uint8Array | null, RepositoriesError>
  >();
  expectTypeOf<ReturnType<typeof reader.resolve>>().toEqualTypeOf<
    Effect.Effect<Source, RepositoriesError>
  >();

  type Read = typeof SourceMetadata.Type & { readonly bytes: Uint8Array };

  expectTypeOf<ReturnType<Source["read"]>>().toEqualTypeOf<
    Effect.Effect<Read | null, RepositoriesError>
  >();
  // @ts-expect-error each source read must distinguish committed bytes from disk bytes
  const raw: Effect.Effect<Uint8Array | null, RepositoriesError> = source.read("entry.txt");
  expectTypeOf<RepositoriesError["reason"]["_tag"]>().toEqualTypeOf<
    "DefaultUnknown" | "ReadFailed" | "MissingPath"
  >();
  expectTypeOf<"layer" extends keyof typeof Repositories ? true : false>().toEqualTypeOf<false>();
  // @ts-expect-error a repository read is not a platform-free synchronous value
  const bytes: Uint8Array | null = reader.read(".fabrika/fabrika.toml");
  // @ts-expect-error a reason must be the contract's tagged fact
  const textReason: RepositoriesError["reason"] = "ReadFailed";
  // @ts-expect-error an explicit repository needs both read operations
  const incomplete: Repository = { snapshot: reader.snapshot, read: reader.read };

  return [bytes, raw, textReason, incomplete];
};

it("type: L13 a repository answers in Effect with tagged reasons, and the class has no static layer", () => {
  expectTypeOf(contract).toBeFunction(); // CI's typecheck runs the uncalled contract above.
});
