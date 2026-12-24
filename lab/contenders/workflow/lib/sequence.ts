// Sequence: ids that are never reused and survive a restart. An ordinary library: it imports the public kernel only.
import { Schema } from "effect"
import { state } from "../kernel.ts"

/** The caller names its sequence. Two sequences with two names do not share a counter. */
export const make = (name: string) => {
  const last = state(`sequence/${name}`, Schema.Number, () => 0)
  return { name: last.name, next: last.update((n) => n + 1) }
}
