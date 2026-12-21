import { Schema } from "effect";

import { ExitSignal, Id, Name, Observed, Pid, Ref } from "./schemas.ts";

export const Operation = Schema.TaggedUnion({
  monitor: { target: Observed, ref: Ref },
  demonitor: { ref: Ref },
  link: { process: Name },
  unlink: { pid: Pid },
  noproc: { pid: Pid },
  exit: { process: Name, id: Schema.optionalKey(Id), pid: Pid, signal: ExitSignal },
});
export type Operation = typeof Operation.Type;

export const Sender = Schema.TaggedUnion({
  app: {},
  process: { name: Schema.String, pid: Pid, id: Schema.optionalKey(Id) },
});
export type Sender = typeof Sender.Type;

export const Exit = Operation.cases.exit;
