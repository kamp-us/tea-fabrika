/**
 * Tells the `watch` program of the first pack which files differ between two commits. It reads the project's own repository alone, which the
 * project opens already, and gives names and never contents. A kalfa without that program gets nothing from here.
 */
import { NodeServices } from "@effect/platform-node";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { packs, type ProjectHosts, type ProjectPlace, ProjectRefused } from "@kalfa/os/command";
import type { Program } from "@kalfa/program";
import { Context, Effect, Layer, Predicate, Result, Schema } from "effect";

import { gitSettings } from "./LocalGit.ts";

const Range = Schema.Struct({ from: CommitId, to: CommitId });
type Range = typeof Range.Type;
const Input = Schema.Struct({ branch: Schema.String, last: Schema.optionalKey(Range) });
const refused = (reason: string) => ({ _tag: "refused" as const, reason });

/** Compares from where the last scan ended. With no commit since then it answers for the same two commits, so a repeat says the same. */
export const changes = Effect.fnUntraced(
  function* (repository: Repository["Service"], input: unknown) {
    const { branch, last } = yield* Schema.decodeUnknownEffect(Input)(input);
    const name = Schema.decodeUnknownResult(Ref.RefName)(`refs/heads/${branch}`);
    if (Result.isFailure(name)) return refused(`"${branch}" is no name of a branch.`);
    const refs = yield* repository.readRefs(name.success);
    const to = refs.find((ref) => ref.name === name.success)?.commit;
    if (!to) return refused(`The project's repository has no branch "${branch}" yet.`);
    const before = last?.to === to ? last.from : last?.to;
    const from = before ?? (yield* repository.readCommit(to)).parents[0] ?? to;
    const range: Range = { from, to };
    const files = from === to ? [] : yield* repository.diff(from, to);
    return { _tag: "compared" as const, range, paths: files.map(({ path }) => path) };
  },
  Effect.catch((error) =>
    Effect.as(
      Effect.logWarning("a scan cannot read the project's repository", error._tag),
      refused("The project cannot compare these commits. Its own terminal says why."),
    ),
  ),
);

type Need = Program.Declaration["needs"][number];
const needOf = (module: unknown): Need | undefined =>
  Predicate.hasProperty(module, "declaration") &&
  Predicate.hasProperty(module.declaration, "needs") &&
  Array.isArray(module.declaration.needs)
    ? module.declaration.needs[0]
    : undefined;

export const commitHosts: ProjectHosts<ProjectPlace> = {
  admissions: [],
  install: Effect.fnUntraced(
    function* ({ git }) {
      const file = packs
        .find(({ name }) => name === "first")
        ?.files.find((one) => one.path === "watch.fab.ts");
      if (!file || !("load" in file)) return Context.empty();
      // The program's own service and contract, since a built kalfa holds a copy of each pack.
      const need = needOf(yield* file.load);
      if (need?.contract.role !== "commits") return Context.empty();
      const repository = Context.get(
        yield* Layer.build(Git.layer({ path: git, settings: gitSettings })),
        Repository,
      );
      return Context.make(need.service, {
        contract: need.contract,
        call: (input: unknown) => changes(repository, input),
      }) as Context.Context<never>;
    },
    Effect.mapError(
      () => new ProjectRefused({ reason: "The project's own repository cannot be opened." }),
    ),
    Effect.provide(NodeServices.layer),
  ),
};
