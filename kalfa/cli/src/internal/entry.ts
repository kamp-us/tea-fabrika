/**
 * What `bin.ts` reads before anything runs: the arguments `kalfa` was given, whether to run this very copy, and the folder it was run in.
 *
 * **Details**
 *
 * A deferred copy is started with the run folder in `KALFA_HERE` and `KALFA_SKIP_INFER` set, so it neither walks to another copy nor loses the folder its person was in. A variable an older copy never reads is harmless, where a flag it does not know would stop it.
 */
import { resolve } from "node:path"; // edge: the run folder is resolved against the current folder before any Effect runs, as Node's own resolve does

/** The flag a person gives to run the copy they named. */
const SKIP = "--skip-infer";

/** What `kalfa` was started with. */
interface Entry {
  /** The arguments for the command, without a leading `--skip-infer`. */
  readonly args: ReadonlyArray<string>;
  /** Whether to run this copy and look for no other. */
  readonly skip: boolean;
  /** The folder `kalfa` was run in, absolute. */
  readonly here: string;
}

/** Reads the arguments, the environment and the current folder. `--skip-infer` is the host's only as the first argument: after it, it is a subcommand's own. */
export const entry = (
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): Entry => {
  const flagged = argv[0] === SKIP;
  const skipped = env.KALFA_SKIP_INFER;
  const given = env.KALFA_HERE;

  return {
    args: flagged ? argv.slice(1) : argv,
    skip: flagged || (skipped !== undefined && skipped !== ""),
    here: given === undefined || given === "" ? cwd : resolve(cwd, given),
  };
};
