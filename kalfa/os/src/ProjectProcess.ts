/** A process of an app's own beside the project, as `kalfa project serve <key>` runs it. This package knows nothing of what one does. */
import type { Effect, Scope } from "effect";

import type { ProjectRefused } from "./Project.ts";
import type { ApprovedPlace } from "./ProjectSetup.ts";

/** Says one line to the person: its state, then what else it holds. The words for them go in `say`. */
export type Line = (
  state: string,
  fields: { readonly say: string } & Readonly<Record<string, string>>,
) => Effect.Effect<void>;

/** One process, which starts and stops by itself, whether the project runs or not. */
export interface ProjectProcess {
  /** What a person calls it, in its `ready` line. */
  readonly role: string;
  /**
   * Takes what only one process may have, and reads and checks what it works by. The files here are the approved ones, and they are compared once
   * more after this and before `run`, since it may have waited.
   */
  readonly open: (place: ApprovedPlace) => Effect.Effect<OpenProcess, ProjectRefused, Scope.Scope>;
}
export interface OpenProcess {
  /** Goes on until it is interrupted, which is a stop. `ready` says that it works, once it does. */
  readonly run: (says: {
    readonly ready: Effect.Effect<void>;
    readonly line: Line;
  }) => Effect.Effect<never, ProjectRefused>;
  /** What the person reads of what goes on after a stop, if anything does. */
  readonly stopped: Effect.Effect<string | undefined>;
}

/** Ends one thing by the id a person typed, as `kalfa project cancel <key> <id>`. It answers with the line they read. */
export type ProjectCancel = (
  place: ApprovedPlace,
  id: string,
) => Effect.Effect<
  { readonly state: string; readonly say: string } & Readonly<Record<string, string>>,
  ProjectRefused
>;
