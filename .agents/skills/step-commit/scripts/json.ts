// json.ts: reading what `gh` and a plan's checker print, as the JSON they promise or as a refusal. Today's lead tooling, run on our own laptop; it is not product.
//
// A value of unknown shape is read with `dig`, one chain of keys at a time: it is there or it is none, so a missing key and a key
// that holds `null` are told apart, and nothing is cast.
import { Array as Arr, Option, Predicate, Schema } from "effect";

/** The JSON a text holds, or none when it is not JSON. */
export const parseJson = (text: string): Option.Option<unknown> =>
  Schema.decodeOption(Schema.fromJsonString(Schema.Json))(text);

/** The value at a chain of keys, or none when a step is not an object that has the next key. */
export const dig = (value: unknown, ...keys: ReadonlyArray<string>): Option.Option<unknown> =>
  Arr.reduce(keys, Option.some(value), (at, key) =>
    Option.flatMap(at, (v) => (Predicate.isObject(v) && Object.hasOwn(v, key) ? Option.some(v[key]) : Option.none())),
  );

/** A JSON value that holds something: not null, false, 0, an empty text, an empty list or an empty object. */
export const present = (value: unknown): boolean =>
  Predicate.isObject(value) ? Object.keys(value).length > 0 : Array.isArray(value) ? value.length > 0 : Boolean(value);

const SHA1 = /^[0-9a-f]{40}$/;

/** A full git object name. */
export const isSha = (value: unknown): value is string => Predicate.isString(value) && SHA1.test(value);

/** A whole number. */
export const isCount = (value: unknown): value is number => Predicate.isNumber(value) && Number.isInteger(value);
