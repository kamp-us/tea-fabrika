/**
 * Which jobs a job of the queue build waited on, read from the checkout's `check.yaml`. GitHub names a finished job by
 * its shown name, so each `name:` of the file is matched against it.
 */
import type { Known } from "./Snapshot.ts";

/** A workflow's name, and each of its jobs with the ids it needs. */
export interface JobGraph {
  readonly workflow: string;
  readonly jobs: ReadonlyArray<{
    readonly id: string;
    readonly needs: ReadonlyArray<string>;
    readonly shownAs: (name: string) => boolean;
  }>;
}

/** Reads a workflow file's text, or says why it cannot. */
export const parse = (_text: string): Known<JobGraph> => {
  throw new Error("not built");
};

/** The shown names each shown name waited on. Unknown when a name fits no job or two, or a needed job is not there. */
export const waitedOn = (
  _graph: JobGraph,
  _names: ReadonlyArray<string>,
): Known<ReadonlyMap<string, ReadonlyArray<string>>> => {
  throw new Error("not built");
};
