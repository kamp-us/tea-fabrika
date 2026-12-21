import { Schema } from "effect";

/** The full digest of a program's resolved build inputs. */
export const ProgramVersion = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("@kalfa/os/ProgramVersion"),
);
export type ProgramVersion = typeof ProgramVersion.Type;
