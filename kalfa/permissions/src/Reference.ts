/**
 * A reference: one subject or one object, a declared type and an id, written `type:id`.
 *
 * **Details**
 *
 * The type is one a model declares, and the id is not empty and holds no whitespace and no `#`. The types refuse a reference that is not of a
 * declared type. A value that got past them with a cast is refused here, when a check or a seed meets it, with a message that names the model.
 */
import { Schema } from "effect";

/**
 * One subject or object: a declared type and an id, written `type:id`.
 *
 * @category models
 */
export type Reference<T extends string> = `${T}:${string}`;

const isId = Schema.is(Schema.String.check(Schema.isPattern(/^[^\s#]+$/u)));

/**
 * The message a text that is no reference is refused with.
 *
 * @internal
 */
export const refusal = (model: string, text: string): string => `"${text}" is no reference of model ${model}`;

/**
 * Whether `text` is a reference of one of `types`: the text before the first `:` is one of them, and the id after it is a good id.
 *
 * @internal
 */
export const isReference = (text: string, types: ReadonlyArray<string>): boolean => {
  const colon = text.indexOf(":");

  return colon !== -1 && types.includes(text.slice(0, colon)) && isId(text.slice(colon + 1));
};

/**
 * Dies, with a message that names the model, unless `text` is a reference of one of `types`.
 *
 * @internal
 */
export const check = (model: string, text: string, types: ReadonlyArray<string>): void => {
  if (!isReference(text, types)) {
    throw new Error(refusal(model, text));
  }
};
