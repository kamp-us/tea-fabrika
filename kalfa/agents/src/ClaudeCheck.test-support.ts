import type { Containers } from "@kalfa/container";
import { Effect } from "effect";

import * as Test from "./Test.ts";

export const MODEL = "haiku";
export const EFFORT = "low";
export const TURNS = 8;
export const NAME = "kalfa-claude-check";
export interface Given {
  readonly containers: Containers;
  readonly image: string;
  readonly login?: string | undefined;
  readonly say: (line: string) => void;
  readonly suite?: typeof Test.suite;
}
export const check = (_: Given): Effect.Effect<boolean> => Effect.succeed(false);
