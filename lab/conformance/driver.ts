/**
 * The one small interface a contender is driven through, from outside, by someone who did not build it.
 * It is Promise based on purpose, so that it favors no model. An adapter turns a contender's own events into the
 * canonical ones below and leaves every other event out.
 */

/** One input to one process. Sending the same `id` again must change nothing. */
export interface Input {
  readonly id: string;
  readonly tag: string;
  readonly data: unknown;
}

/**
 * A canonical event. The suite reads only these tags, with these shapes:
 *
 * - notes: `saved { id, text }`, `found { text, notes: [{ id, text }] }`, `archived { id }`, `missing { id }`
 * - watch: `scanned { changes: [{ path, change }] }`, `changed { path, change }`
 * - brief: `matched { path, notes: [{ id, text }] }`, `unmatched { path }`, `repeated { path }`
 */
export interface Said {
  readonly tag: string;
  readonly data: unknown;
}

export interface Change {
  readonly path: string;
  readonly change: string;
}

/** The fake host that Watch asks. The suite sets what it answers and counts how often it was asked. */
export interface Host {
  changes(folder: string): Promise<ReadonlyArray<Change>>;
}

/** One running copy of the whole world over one storage folder. */
export interface Running {
  /**
   * Delivers one input and resolves when its step is durably done. The canonical inputs:
   * notes `save { text }`, `find { text }`, `archive { id }`, `undo {}`, `redo {}`;
   * watch `scan {}` (says `scanned`), `poll {}` (one round of "every so often": says `changed` once per new change);
   * brief `heard { text, notes }`, `changed { path, change }` (the same inputs its connections feed).
   * After a kill it rejects.
   */
  send(process: string, input: Input): Promise<void>;
  /** Resolves when no delivery between processes is still under way. */
  settle(): Promise<void>;
  /** Every canonical event the process has said, in order, as a restart would find them. */
  said(process: string): Promise<ReadonlyArray<Said>>;
  /** Drops all memory at once, with no clean shutdown. What is stored stays. */
  kill(): Promise<void>;
  /**
   * Optional. Arms a kill just before the nth storage call from now (1 is the next one). When it fires, the running
   * copy is dead: every pending and later call of `send`, `settle` and `said` rejects. `Infinity` disarms it.
   */
  killAtStorageCall?(n: number): void;
}

/**
 * A contender, as the suite sees it. `start` builds the world over `dir`, or builds it again after a kill:
 * processes `notes-a` and `notes-b` (Notes), `watch` (Watch on folder `repo`) and `brief` (Brief),
 * with the connections `notes-a.found -> brief.heard` and `watch.changed -> brief.changed`.
 */
export interface Driver {
  readonly name: string;
  readonly can: {
    readonly undo: boolean;
    readonly watch: boolean;
    readonly brief: boolean;
    readonly killAtStorageCall: boolean;
  };
  start(dir: string, host: Host): Promise<Running>;
}
