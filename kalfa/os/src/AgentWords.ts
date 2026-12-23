/**
 * Every line a person reads about an agent they summon or stop, in one place, so a change of words is one edit here.
 * The words were agreed on ticket 4387.
 */
interface Running {
  readonly human: string;
  readonly name: string;
  readonly effort?: string;
  /** Whether an agent can take a turn on this project yet. */
  readonly takesTurns: boolean;
}

/** Said each time it runs, so the same line again reads the same. */
export const runs = ({ human, name, effort, takesTurns }: Running): [string, ...string[]] => [
  `@${name} runs on the project's computer, not on yours.`,
  "You pay for its turns." + (takesTurns ? "" : " It can't take any yet."),
  effort === undefined
    ? "Its model is not checked yet. It is checked before its first turn."
    : "Its model and effort are not checked yet. They are checked before its first turn.",
  `Open its room: kalfa program fabsh --room /users/${human}/agents/${name}`,
];
export const otherSettings = (name: string) =>
  `You already have @${name}, with other settings. Pick another name, or type stop @${name} first.`;
export const nameHeld = (name: string) =>
  `You already use the name ${name} for something else. Pick another name.`;
export const down = (name: string) => `@${name} is down. Type stop @${name}, then summon it again.`;
export const notStarted = (name: string) =>
  `@${name} could not start, so it left again. Try again.`;
export const noHarness = (typed: string, harnesses: readonly string[]) =>
  `This project has no harness called ${typed}. It has: ${harnesses.join(", ")}.`;
export const badName =
  "An agent's name has small letters, digits, - and _, and starts with a letter or digit.";
export const usage =
  "Use: summon agent --harness <harness> --model <model> --effort <effort> as <name>. You can leave out --effort.";
export const noAgents =
  "This project has no agents. Set it up with kalfa project configure, from a kalfa that has them.";
export const olderProject =
  "This project can't summon agents yet. Update kalfa on the project's computer first.";
/**
 * A guard. A further laptop has no room prompt, and `kalfa up` starts only with the device key that this computer
 * registered with. So it comes up only when that key can't be read any more, such as after its file is gone.
 */
export const noDevice = "This computer can't sign for an agent. Use the one you set up first.";
export const refused = "The project could not accept this line.";
export const offline = "Offline · nothing sent";
/** Also the answer when the agent is somebody else's, or gone. */
export const noJob = "No such job in this room. Check the name and try again.";
export { unknown } from "./RemovalWords.ts";

/** Asked only in a room that had a job of the same name. */
export const question = (name: string, action: "stop" | "kill") => ({
  details: [`@${name} is your agent, not a job in this room.`, "This ends it for good."] as const,
  line: `${action} @${name} --yes`,
});
export const stopped = (name: string) => `${name} stopped by you`;
