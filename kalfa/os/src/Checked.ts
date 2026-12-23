import * as Fabsh from "@kalfa/fabsh";

import { runsPlain } from "./RunsWith.ts";

/**
 * A check of a line or a file runs the plain checks of the programs it names, and so does comparing what one offers with what another needs.
 * A value or a type can also have code of its own that says what it is. Take these here, and not from the language itself.
 */
const apart =
  <Given extends readonly unknown[], A>(check: (...given: Given) => A) =>
  (...given: Given): A =>
    runsPlain(() => check(...given));

export const check = apart(Fabsh.check);
export const checkArgs = apart(Fabsh.checkArgs);
export const checkGiven = apart(Fabsh.checkGiven);
export const checkPaths = apart(Fabsh.checkPaths);
export const inspectScript = apart(Fabsh.inspectScript);
export const serves = apart(Fabsh.serves);
export const cannotAnswer = apart(Fabsh.cannotAnswer);
export const usesOf = apart(Fabsh.usesOf);
export const typeText = apart(Fabsh.typeText);
export const valueText = apart(Fabsh.valueText);
