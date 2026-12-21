import { Effect } from "effect";
import * as Esbuild from "esbuild";

import { failure } from "./BuildError.ts";

export { BuildError, failure } from "./BuildError.ts";

export type CompilerOptions = Esbuild.BuildOptions & { metafile: true; write: false };
export type Build = Esbuild.BuildResult<CompilerOptions>;

export const compile = (options: CompilerOptions) =>
  Effect.tryPromise({
    try: () => Esbuild.build(options),
    catch: (cause) => failure("build", cause),
  });
