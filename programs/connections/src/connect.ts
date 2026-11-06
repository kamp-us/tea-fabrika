import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, flag, input, kind, output} from "@kampus/fabrika-old";
import {Effect, Schema} from "effect";
import {ConnectionManager, TOOLS, ToolName, Via} from "./manager.ts";

// Design 3 of the connectors study: connect from the line, typed like a command.
//
//   tsh> connect --to linear | pick     not signed in: the stand-in sign-in; ↵ signs in, the
//                                       account goes down the pipe, and connect ends
//   tsh> connect --to github | pick     signed in already: the account goes on at once
//   tsh> connect --to linear            alone: signs in, and prints who it signed in as
//
// One job: sign in, hand the account on. What to pick is pick's. tsh has no bare word after a
// program's name (packages/fabrika/src/shell/grammar.ts: `part --flag value | input=value`), so
// the tool is a flag: `connect --to linear`, not `connect linear`.

/** The person signing in: made up. A real build reads it from the host's Author. */
const WHO = "owner";

/** The account signed in: what pick takes. No token: a real one stays in the person's store (K4). */
export const Account = Schema.Struct({tool: ToolName, as: Schema.String});
export type Account = typeof Account.Type;

export const Shown = Schema.Struct({
	tool: ToolName,
	name: Schema.String,
	only: Schema.String,
});
export type Shown = typeof Shown.Type;

const Model = Schema.Struct({tool: ToolName});
type Model = typeof Model.Type;

const door = defineMachine({
	types: {
		model: {} as Model,
		msg: {} as {readonly type: "to"; readonly tool: ToolName},
		ctx: undefined,
	},
	cmds: [],
	init: (loaded): readonly [Model, readonly []] => [loaded ?? {tool: "linear"}, []],
	update: {to: (_s, m): readonly [Model, readonly []] => [{tool: m.tool}, []]},
});

export const connect = defineProgram({
	name: "connect",
	description:
		"Sign in to one tool with your own account, then hand the account down the pipe: `connect --to linear | pick`. Signed in already, it hands it on at once. A stand-in sign-in, on a fake. It has a window while it waits.",
	flags: {
		to: flag(ToolName, "The tool to sign in to: linear or github."),
	},
	inputs: {
		signIn: input(
			Schema.Struct({via: Via}),
			"The stand-in sign-in: records the person, and nothing else. A person only.",
			{personOnly: true},
		),
		quit: input(Schema.Null, "The window quits, signing in to nothing."),
	},
	outputs: {
		account: output(Account, "The account signed in: what pick takes.", {
			person: {line: (a) => `Signed in to ${TOOLS[a.tool].name} as ${a.as}.`},
		}),
	},
	machines: {
		door: kind({
			machine: door,
			state: Model,
			parent: "main",
			options: () => ({ctx: undefined}),
			drawing: () => ({name: "door", steps: {}}),
			status: (s) => s.tool,
		}),
	},
	view: {
		machine: "door",
		data: Shown,
		of: (s) => ({tool: s.tool, name: TOOLS[s.tool].name, only: TOOLS[s.tool].only}),
	},
	main: ({flags, serve, send, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const tool = flags.to;
			const as = (yield* manager.now).find((c) => c.tool === tool)?.as ?? null;
			// Signed in already: nothing to ask, so no window waits.
			if (as !== null) return yield* send("account", {tool, as});
			const runtime = yield* (yield* run(door, {ctx: undefined})).ready;
			yield* runtime.dispatch({type: "to", tool}).pipe(Effect.orDie);
			yield* watch("door", "door", runtime);
			let signed = false;
			yield* serve(
				{
					signIn: () =>
						Effect.gen(function* () {
							yield* manager.signIn(tool, WHO);
							signed = true;
							return yield* end;
						}),
					quit: () => end,
				},
				{until: ["signIn", "quit"]},
			);
			if (signed) yield* send("account", {tool, as: WHO});
		}).pipe(Effect.scoped),
});
