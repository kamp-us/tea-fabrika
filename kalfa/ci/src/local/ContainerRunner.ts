/** Not built yet: the laws beside this file say what it has to do. */
import type * as Container from "@kalfa/container";
import { type Duration, Effect, Layer } from "effect";

import { JobRunner } from "./JobRunner.ts";

export interface ContainerOptions extends Pick<
  Container.Spec,
  "image" | "size" | "cpus" | "memory" | "tmp"
> {
  readonly builds: string;
  readonly gitDirectory: string;
  readonly stopWait: Duration.Duration;
  readonly tool?: string;
}

export const runnerOver = (
  _containers: Container.Containers,
  _options: Omit<ContainerOptions, "stopWait">,
): Effect.Effect<JobRunner["Service"]> => Effect.die("the container runner is not built");

export const containerRunner = (_options: ContainerOptions): Layer.Layer<JobRunner> =>
  Layer.effect(JobRunner, Effect.die("the container runner is not built"));
