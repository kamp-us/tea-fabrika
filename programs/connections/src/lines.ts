import {Schema} from "effect";
import {type Reach, reachName, type ToolName, Via} from "./manager.ts";

// Design 3's one rule: everything a person can click is also a line they could type and save.
// The lines live here, once, so a window that shows "the line for this" and the program that runs
// it cannot drift.
//
//   lineFor.connect("linear")                               connect --to linear | pick
//   lineFor.pick("linear", {_tag: "team", team: "Support"})  connect --to linear | pick --team Support
//   lineFor.revoke("g4")                                    revoke --grant g4

export const lineFor = {
	connect: (tool: ToolName) => `connect --to ${tool} | pick`,
	pick: (tool: ToolName, reach: Reach) =>
		`connect --to ${tool} | pick ${reach._tag === "team" ? "--team" : "--folder"} ${reachName(reach)}`,
	revoke: (id: string) => `revoke --grant ${id}`,
	disconnect: (tool: ToolName) => `disconnect --from ${tool}`,
};

/** A window put a line on the clipboard: which line, and by a key or a click. Recorded, so it is said. */
export const Copied = Schema.Struct({line: Schema.String, via: Via});
export type Copied = typeof Copied.Type;

/** What every window says once it has copied a line. */
export const COPIED = "Copied. Paste it at a tsh prompt with ⌘V, then press ↵.";
