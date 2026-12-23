export { check, checkStart, type Checked, type Choices, type Selected } from "./Check.ts";
export type { Entry, Fault, Hint, Line, Range, Reading, SourceHandle } from "./Syntax.ts";
export { ProgramSelection, Step, typeText, valueText } from "./internal/fields.ts";
export { answers, hint, read } from "./internal/read.ts";
export { afterResult } from "./internal/result.ts";
export { isName, mentions } from "./internal/cursor.ts";
export { LineHost, openPrompt, type Look, type Looked, type Reply } from "./Prompt.ts";
export {
  checkArgs,
  checkGiven,
  checkScript,
  inspectScript,
  importPath,
  type ScriptFile,
} from "./Script.ts";
export { checkPaths } from "./internal/paths.ts";
export {
  actorOf,
  cannotAnswer,
  type Default,
  needsOf,
  rowOf,
  Segment,
  serves,
  Use,
  tooRare,
  type Aspect,
  type OperationUse,
  type Provider,
  type Traced,
  unserved,
  usesOf,
} from "./Uses.ts";
