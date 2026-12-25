/**
 * The one public client of the matched study. Every implementation of an application, on either API, is reached
 * through this port and nothing else. Tests and client scripts import this file and no implementation.
 * Frozen before any author started. See `README.md`.
 */
export type Reply =
  | { readonly ok: unknown }
  /** A declared failure: `tag` is its name, `data` its fields. */
  | { readonly failed: { readonly tag: string; readonly data?: unknown } };

export interface App {
  /** Sends one input under a message id. The same id sent again must give the first reply, and do nothing new. */
  readonly send: (id: string, input: string, payload: unknown) => Promise<Reply>;
  /** Asks a question. It changes nothing. A question that is refused gives `failed`. */
  readonly read: (name: string, argument?: unknown) => Promise<Reply>;
  /** Every announcement so far, oldest first. */
  readonly events: () => Promise<ReadonlyArray<{ readonly tag: string; readonly data: unknown }>>;
  /** Kills the running program and opens the same saved record again, with the same code. */
  readonly reopen: () => Promise<void>;
  readonly close: () => Promise<void>;
}

/** An implementation gives one function: open the application on an empty folder. Each `dir` is its own world. */
export type Open = (dir: string) => Promise<App>;
