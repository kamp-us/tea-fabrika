import { expect, expectTypeOf, it } from "@effect/vitest";
import type { BranchName } from "@kalfa/git/Ref";
import { Effect } from "effect";
import type { HostRefused, ReadError, SettingRefused, WriteError } from "./Errors.ts";
import { CodeHost, HostSettings, Read, type RepositoryPath, Write } from "./index.ts";
import { writerOf } from "./internal/write.ts";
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
    "commit" | "comment" | "open" | "close" | "postCheck" | "putHostSettings"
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

const putTypes = (repository: RepositoryPath.RepositoryPath, patch: Patch, read: CodeHost.CodeHost["Service"]) => {
  type Put = Effect.Effect<HostSettings.HostSettings, WriteError | SettingRefused, CodeHost.HostSettingsWriter>;
  expectTypeOf(HostSettings.putHostSettings).toEqualTypeOf<
    (repository: RepositoryPath.RepositoryPath, patch: Patch) => Put
  >();
  expectTypeOf(writerOf<"putHostSettings">).returns.toEqualTypeOf<CodeHost.HostSettingsWriter["Service"]>();
  expectTypeOf<CodeHost.HostSettingsWriter["Service"]>().toEqualTypeOf<{
    readonly write: (
      write: Write.Write<"putHostSettings">,
    ) => Effect.Effect<HostSettings.HostSettings, WriteError | SettingRefused>;
  }>();
  const write = Write.Write.putHostSettings(repository, patch);
  expectTypeOf(write).toEqualTypeOf<Write.Write<"putHostSettings">>();
  expectTypeOf<keyof typeof write>().toEqualTypeOf<"name" | "attributes" | "answered">();
  expectTypeOf<keyof (typeof SettingRefused)["Encoded"]>().toEqualTypeOf<"_tag">();
  expectTypeOf(
    HostSettings.putHostSettings(repository, patch).pipe(Effect.provideService(CodeHost.CodeHost, read)),
  ).toEqualTypeOf<Put>();
  return [
    // @ts-expect-error the reader cannot write
    read.write(write),
    // @ts-expect-error the comment writer cannot write settings
    CodeHost.CommentWriter.use((writer) => writer.write(write)),
    // @ts-expect-error a structural copy is not a settings write
    CodeHost.HostSettingsWriter.use((writer) => writer.write({ ...write })),
  ];
};

it("HP5 type: a public put needs only its dedicated writer and returns the exact settings and failure types", () => {
  expectTypeOf(putTypes).toBeFunction();
});
