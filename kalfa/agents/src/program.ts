/** A summoned agent is one signed join and one supervised child. */
export {
  Request,
  Started,
  SummonRefused,
  Work,
  checkWork,
  supervise,
  whereis,
} from "./program/agent.ts";
export { make } from "./program/lifecycle.ts";
export { Turns, operation, type TurnOperation } from "./program/turn.ts";
export { makeTurns } from "./program/host.ts";
export type { PrivateRequest, Reply } from "./program/work.ts";
