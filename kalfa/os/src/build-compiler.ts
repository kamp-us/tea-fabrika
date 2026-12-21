import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Effect, Redacted, Schema } from "effect";
import * as Esbuild from "esbuild";

/** A program version could not be determined from the selected entry. */
export class BuildError extends Schema.TaggedError<BuildError>()("BuildError", {
  reason: Schema.Literals(["build", "input"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

export const failure = (reason: BuildError["reason"], cause: unknown) =>
  new BuildError({ reason, cause: Redacted.make(cause) });

export type CompilerOptions = Esbuild.BuildOptions & { metafile: true; write: false };
export type Build = Esbuild.BuildResult<CompilerOptions>;

export const compile = (options: CompilerOptions) =>
  Effect.tryPromise({
    try: () => Esbuild.build(options),
    catch: (cause) => failure("build", cause),
  });
