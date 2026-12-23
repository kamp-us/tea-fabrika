/**
 * A `globalSetup` file of the integration run, and the first step of `test:two` (`test:one` builds the host, which does the same work). A host that runs from source builds its own programs once per checkout to learn their versions,
 * and keeps them in `.turbo/installed.json`. On a fresh checkout that takes over ten seconds, which the first law of each worker would pay out
 * of its own time limit, all at once. Here the run pays it once, before any law.
 */
import { Effect } from "effect";

import { installed } from "./Installed.ts";

export const setup = () => Effect.runPromise(Effect.asVoid(installed));
