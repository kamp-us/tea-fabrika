import * as Fabsh from "@kalfa/fabsh";

import { runsPlain } from "./RunsWith.ts";

/** A check of a line or a file runs the plain checks of the programs it names. Take these here, and not from the language itself. */
const apart =
  <Given extends readonly unknown[], A>(check: (...given: Given) => A) =>
  (...given: Given): A =>
    runsPlain(() => check(...given));

export const check = apart(Fabsh.check);
export const checkArgs = apart(Fabsh.checkArgs);
export const checkGiven = apart(Fabsh.checkGiven);
export const inspectScript = apart(Fabsh.inspectScript);
