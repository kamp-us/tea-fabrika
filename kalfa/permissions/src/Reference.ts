/**
 * A reference: one subject or one object, a declared type and an id, written `type:id`.
 *
 * **Details**
 *
 * The type is one a model declares, and the id is not empty and holds nothing a regular expression's `\s` matches under the `u` flag (which holds
 * U+FEFF), no `#` and no `:`, so a reference splits one way. The types refuse a reference that is not of a declared type. A value that got past them
 * with a cast is refused when a check or a seed meets it, with a message that names the model.
 */
import { Schema } from "effect";

/**
 * One subject or object: a declared type and an id, written `type:id`.
 *
 * @category models
 */
export type Reference<T extends string> = `${T}:${string}`;

const isId = Schema.is(Schema.String.check(Schema.isPattern(/^[^\s#:]+$/u)));

/** The message a text that is no reference is refused with. */
export const refusal = (model: string, text: string): string =>
  `"${text}" is no reference of model ${model}`;

/** Whether `text` is a reference of one of `types`: the text before the first `:` is one of them, and the id after it is a good id. */
export const isReference = (text: string, types: ReadonlyArray<string>): boolean => {
  const colon = text.indexOf(":");

  return colon !== -1 && types.includes(text.slice(0, colon)) && isId(text.slice(colon + 1));
};

/** The type of a reference: the text before its `:`. */
export const typeOf = (reference: string): string => reference.slice(0, reference.indexOf(":"));
