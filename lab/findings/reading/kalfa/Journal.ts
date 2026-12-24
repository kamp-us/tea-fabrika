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
 * The storage of every process.
 *
 * @stability experimental
 * @category services
 * @since 0.1.0
 */
export class Journal extends Context.Service<Journal, {
  readonly read: (process: string) => Effect.Effect<ReadonlyArray<string>, JournalError>
  readonly append: (process: string, line: string) => Effect.Effect<void, JournalError>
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
    append: (process, line) => Effect.sync(() => void lines.set(process, [...(lines.get(process) ?? []), line]))
  })
})
