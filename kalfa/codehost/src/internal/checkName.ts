/**
 * A check's exact name. It sits apart from `Check.ts` so `RefRule.ts`, and with it `Errors.ts`, can name one with no import cycle:
 * `Check.ts` imports the writes, and the writes import the ref rule.
 */
import { Schema } from "effect";

/** The check's exact name as given by the host. */
export const CheckName = Schema.String.pipe(Schema.brand("@kalfa/codehost/CheckName"));

export type CheckName = typeof CheckName.Type;
