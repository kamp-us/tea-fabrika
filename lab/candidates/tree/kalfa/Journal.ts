/**
 * Where processes are kept: one append-only list of lines for each process. A step is one line.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Layer, Schema } from "effect"

/**
 * The journal could not be read or written.
 *
 * @stability experimental
 * @category errors
 * @since 0.1.0
 */
export class JournalError extends Schema.TaggedError<JournalError>("@kalfa/program/Journal/JournalError")(
  "JournalError",
  { cause: Schema.Defect() }
) {}

/**
 * The journal already holds a line at this place: another copy of the process is running, and it is the one that goes on.
 *
 * @stability experimental
 * @category errors
 * @since 0.1.0
 */
export class TakenOver extends Schema.TaggedError<TakenOver>("@kalfa/program/Journal/TakenOver")(
  "TakenOver",
  { process: Schema.String }
) {}

/**
 * The storage of every process.
 *
 * **Details**
 *
 * `append` keeps a line only when the journal holds exactly `at` lines. The store checks it, not the caller.
 *
 * @stability experimental
 * @category services
 * @since 0.1.0
 */
export class Journal extends Context.Service<Journal, {
  readonly read: (process: string) => Effect.Effect<ReadonlyArray<string>, JournalError>
  readonly append: (process: string, at: number, line: string) => Effect.Effect<void, JournalError | TakenOver>
}>()("@kalfa/program/Journal") {}

/**
 * Keeps processes in memory, for tests.
 *
 * @stability experimental
 * @category layers
 * @since 0.1.0
 */
export const layerMemory: Layer.Layer<Journal> = Layer.sync(Journal, () => {
  const lines = new Map<string, Array<string>>()
  return Journal.of({
    read: (process) => Effect.sync(() => [...(lines.get(process) ?? [])]),
    append: (process, at, line) =>
      Effect.suspend(() => {
        const held = lines.get(process) ?? []
        if (held.length !== at) return Effect.fail(new TakenOver({ process }))
        lines.set(process, [...held, line])
        return Effect.void
      })
  })
})
