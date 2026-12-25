/**
 * What changed in one saved value, small. A step saves this and never the whole value, so a long list with one more
 * item costs one item.
 *
 * The operations are upstream's `JsonPatch`, and upstream applies them. Only the comparison is ours: upstream compares
 * two lists place by place, so a list that lost its first item differs everywhere.
 */
import { JsonPatch, Schema } from "effect"

type Json = Schema.Json

const Operation = Schema.Union([
  Schema.Struct({ op: Schema.Literals(["add", "replace"]), path: Schema.String, value: Schema.Json }),
  Schema.Struct({ op: Schema.Literal("remove"), path: Schema.String })
])

/** `set`: the whole value. `unset`: nothing is saved any more. `ops`: small changes to the value that was there. */
export const Patch = Schema.Union([
  Schema.Struct({ set: Schema.Json }),
  Schema.Struct({ unset: Schema.Literal(true) }),
  Schema.Struct({ ops: Schema.Array(Operation) })
])
export type Patch = typeof Patch.Type

const isObject = (value: Json | undefined): value is Schema.JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Whether two saved values are the same. The order of keys does not matter. */
export const same = (a: Json | undefined, b: Json | undefined): boolean => {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]))
  if (!isObject(a) || !isObject(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
}

/** How many items may have left the front of a list before it is compared place by place. */
const FRONT = 8

const compare = (a: Json, b: Json, path: string, ops: Array<JsonPatch.JsonPatchOperation>): void => {
  if (same(a, b)) return
  if (Array.isArray(a) && Array.isArray(b)) {
    let before: ReadonlyArray<Json> = a
    const left = b.length === 0 ? 0 : before.slice(0, FRONT + 1).findIndex((item) => same(item, b[0]))
    if (left > 0) {
      for (let i = 0; i < left; i++) ops.push({ op: "remove", path: `${path}/0` })
      before = before.slice(left)
    }
    const shorter = Math.min(before.length, b.length)
    let start = 0
    while (start < shorter && same(before[start], b[start])) start++
    let end = 0
    while (end < shorter - start && same(before[before.length - 1 - end], b[b.length - 1 - end])) end++
    const [old, now] = [before.length - end, b.length - end]
    for (let i = start; i < Math.min(old, now); i++) compare(before[i]!, b[i]!, `${path}/${i}`, ops)
    for (let i = old - 1; i >= Math.max(start, now); i--) ops.push({ op: "remove", path: `${path}/${i}` })
    for (let i = Math.max(start, old); i < now; i++) ops.push({ op: "add", path: `${path}/${i}`, value: b[i]! })
    return
  }
  if (isObject(a) && isObject(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const at = `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`
      if (!Object.hasOwn(b, key)) ops.push({ op: "remove", path: at })
      else if (!Object.hasOwn(a, key)) ops.push({ op: "add", path: at, value: b[key]! })
      else compare(a[key]!, b[key]!, at, ops)
    }
    return
  }
  ops.push({ op: "replace", path, value: b })
}

/** What turns `before` into `after`, or nothing when they are the same. Checked: applied to `before`, it gives `after`. */
export const between = (before: Json | undefined, after: Json | undefined): Patch | undefined => {
  if (same(before, after)) return undefined
  if (after === undefined) return { unset: true }
  if (before === undefined || typeof after !== "object" || after === null) return { set: after }
  const ops: Array<JsonPatch.JsonPatchOperation> = []
  compare(before, after, "", ops)
  const small = ops.length <= 64 || JSON.stringify(ops).length < JSON.stringify(after).length
  return small && ops[0]?.path !== "" && same(JsonPatch.apply(ops, before), after) ? { ops } : { set: after }
}

export const apply = (patch: Patch, before: Json | undefined): Json | undefined => {
  if ("set" in patch) return patch.set
  if ("unset" in patch) return undefined
  if (before === undefined) throw new Error("a saved change has no value to change")
  return JsonPatch.apply(patch.ops, before)
}

/** The value after a change, if the change fits: made and then taken back, it must give what is there now. */
export const fits = (redo: Patch, undo: Patch, now: Json | undefined): { readonly value: Json | undefined } | undefined => {
  try {
    const value = apply(redo, now)
    return same(apply(undo, value), now) ? { value } : undefined
  } catch {
    return undefined
  }
}

/** A 32 bit print of a text. It is saved, so it must never change: hence not Effect's `Hash`. It finds damage, not a forger. */
export const print = (text: string): number => {
  let print = -2128831035
  for (let i = 0; i < text.length; i++) print = Math.imul(print ^ text.charCodeAt(i), 16777619)
  return print
}

/** The places that a change touches, with the values left out. It is for `apart` alone, and never applied. */
export const place = (patch: Patch): Patch =>
  "ops" in patch ? { ops: patch.ops.map((op) => (op.op === "remove" ? op : { ...op, value: null })) } : { set: null }

/** What one change leans on: the places it touches. To add or remove an item of a list moves the others, so it leans on the whole list. */
const reach = (patch: Patch): ReadonlyArray<string> =>
  "ops" in patch
    ? patch.ops.map(({ op, path }) => (op !== "replace" && /\/(\d+|-)$/.test(path) ? path.slice(0, path.lastIndexOf("/")) : path))
    : [""]

/** Whether two changes of one value touch different places, so that either can be taken back and the other still fits. */
export const apart = (a: Patch, b: Patch): boolean =>
  reach(a).every((one) => reach(b).every((two) => !`${one}/`.startsWith(`${two}/`) && !`${two}/`.startsWith(`${one}/`)))
