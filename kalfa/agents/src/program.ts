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
