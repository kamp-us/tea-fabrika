import { expect, expectTypeOf, it } from "@effect/vitest";
import type { BranchName } from "@kalfa/git/Ref";
import { Effect } from "effect";
import type { HostRefused, ReadError } from "./Errors.ts";
import { CodeHost, HostSettings, Read, type RepositoryPath, type Write } from "./index.ts";
import * as MemoryHost from "./MemoryHost.ts";

type Value = {
  readonly mergeCommit: boolean;
  readonly squash: boolean;
  readonly rebase: boolean;
  readonly defaultBranch: BranchName;
  readonly deleteSourceBranch: boolean;
  readonly autoMerge: boolean;
};
type Patch = { readonly [Field in keyof Value]?: Value[Field] };
type ReadName = "changeRequest" | "changeRequests" | "reviews" | "checks" | "hostSettings";

const settingsTypes = (value: Value, repository: RepositoryPath.RepositoryPath, host: CodeHost.CodeHost["Service"]) => {
  expectTypeOf(HostSettings.HostSettings.fields).toHaveProperty("defaultBranch");
  expectTypeOf<keyof typeof HostSettings.HostSettings.fields>().toEqualTypeOf<keyof Value>();
  expectTypeOf<keyof (typeof HostSettings.HostSettings)["Encoded"]>().toEqualTypeOf<keyof Value>();
  expectTypeOf<Pick<HostSettings.HostSettings, keyof Value>>().toEqualTypeOf<Value>();
  expectTypeOf<HostSettings.Field>().toEqualTypeOf<keyof Value>();
  expectTypeOf<HostSettings.Patch>().toEqualTypeOf<Patch>();
  expectTypeOf<(typeof HostSettings.Patch)["Encoded"]>().toEqualTypeOf<{
    readonly [Field in keyof Value]?: Field extends "defaultBranch" ? string : Value[Field];
  }>();
  expectTypeOf(new HostSettings.HostSettings(value).differences({})).toEqualTypeOf<ReadonlyArray<keyof Value>>();
  expectTypeOf(MemoryHost.hostSettings).toEqualTypeOf<
    (
      repository: RepositoryPath.RepositoryPath,
    ) => Effect.Effect<HostSettings.HostSettings, ReadError, MemoryHost.MemoryHost>
  >();
  const onlyCodeHost = MemoryHost.hostSettings(repository).pipe(Effect.provideService(CodeHost.CodeHost, host));
  expectTypeOf(onlyCodeHost).toEqualTypeOf<
    Effect.Effect<HostSettings.HostSettings, ReadError, MemoryHost.MemoryHost>
  >();
  const read = Read.Read.hostSettings(repository);
  expectTypeOf(read).toEqualTypeOf<Read.Read<HostSettings.HostSettings>>();
  expectTypeOf(host.get(read)).toEqualTypeOf<Effect.Effect<HostSettings.HostSettings, ReadError>>();
  expectTypeOf(CodeHost.CodeHost.use((service) => service.get(read))).toEqualTypeOf<
    Effect.Effect<HostSettings.HostSettings, ReadError, CodeHost.CodeHost>
  >();
  expectTypeOf<Read.Name>().toEqualTypeOf<ReadName>();
  expectTypeOf<keyof Read.Reads>().toEqualTypeOf<ReadName>();
  expectTypeOf<Exclude<keyof typeof Read.Read, "prototype">>().toEqualTypeOf<ReadName>();
  expectTypeOf<keyof CodeHost.CodeHost["Service"]>().toEqualTypeOf<"get">();
  expectTypeOf<Exclude<keyof typeof Write.Write, "prototype">>().toEqualTypeOf<
    "commit" | "comment" | "open" | "close" | "postCheck"
  >();
  return [
    // @ts-expect-error the repository must be a branded path
    MemoryHost.hostSettings("owner/project"),
    // @ts-expect-error the default branch must be a branded branch name
    new HostSettings.HostSettings({ ...value, defaultBranch: "main" }),
    // @ts-expect-error absence is not a supplied undefined
    new HostSettings.HostSettings(value).differences({ autoMerge: undefined }),
    // @ts-expect-error the public read also requires the branded path
    Read.Read.hostSettings("owner/project"),
  ];
};

it("HS7 type: settings have exact keys and brands, and their public read needs only CodeHost", () => {
  expectTypeOf(settingsTypes).toBeFunction();
});

it("HP5 type: the synthetic put has the exact path, patch, answer, refusal and service types", () => {
  expect(MemoryHost).toHaveProperty("putHostSettings");
  expectTypeOf(MemoryHost.putHostSettings).toEqualTypeOf<
    (
      repository: RepositoryPath.RepositoryPath,
      patch: Patch,
    ) => Effect.Effect<HostSettings.HostSettings, HostRefused, MemoryHost.MemoryHost>
  >();
});
