import type { Effect } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import { makeWith } from "./containers.ts";
import { computer } from "./internal/computer.ts";
import type { Containers, Settings } from "./values.ts";

export {
  type Containers,
  type Found,
  type Guest,
  HOME,
  Job,
  JobState,
  type Kept,
  Refused,
  type Settings,
  Spec,
  Start,
} from "./values.ts";

/** The containers on this computer, through Apple's `container` command. Make it once for a process. */
export const make = (
  settings?: Partial<Settings>,
): Effect.Effect<Containers, never, ChildProcessSpawner.ChildProcessSpawner> =>
  makeWith(computer, settings);
