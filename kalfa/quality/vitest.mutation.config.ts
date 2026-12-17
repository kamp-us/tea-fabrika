// The config mutator runs a package's tests with (`--config`), one file for every package: the package's own
// vitest.config.ts, read from the folder mutator runs in (pnpm's exec runs it in each package's folder), less its
// integration and visual laws.
import { mutation, packageConfig } from "./src/vitest/index.ts";

export default mutation(await packageConfig(process.cwd()));
