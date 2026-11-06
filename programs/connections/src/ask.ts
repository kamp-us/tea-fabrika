import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind, output} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	reachName,
	ToolName,
	Via,
} from "./manager.ts";

// The program that reads: one question, answered from what it was granted. Kept small, since the
// study is about connecting, not answering. The answer is made up, from the fake's places.
//
//   tsh> ask | connections | pick
//   ask: Linear not connected: "Linear issues would show here", and Connect Linear (c)
//   connect {tool: "linear"}   sent down the pipe as want: connections selects Linear, pick opens it
//   (Support picked in pick)   the answer now cites SUP-41, SUP-44 and SUP-47

/** The made-up reads: what each granted place gives the answer. Design 2's ask reads them too. */
export const READS: Readonly<Record<string, {readonly cites: string; readonly says: string}>> = {
	Support: {
		cites: "SUP-41, SUP-44, SUP-47",
		says: "Six Support issues since Nov 2 are about sign-in, against one the week before.",
	},
	Platform: {
		cites: "PLA-208",
		says: "Platform moved sign-in to the new session store on Nov 2.",
	},
	"acme/docs/docs/": {
		cites: "docs/sign-in.md",
		says: "The sign-in guide still shows the old session screen.",
	},
	"acme/web/docs/": {
		cites: "docs/login.md",
		says: "The web app's own login notes still say a session lasts a day; it is an hour now.",
	},
	Tickets: {
		cites: "#4410, #4415",
		says: "Nine HubSpot tickets since Nov 2 mention sign-in, from four companies.",
	},
};

export const Source = Schema.Struct({
	tool: ToolName,
	name: Schema.String,
	/** What is read, or why nothing is: "Not connected", "Nothing picked". */
	line: Schema.String,
	read: Schema.Boolean,
});
export type Source = typeof Source.Type;

export const Shown = Schema.Struct({
	question: Schema.String,
	answer: Schema.Array(Schema.Struct({says: Schema.String, cites: Schema.String})),
	sources: Schema.Array(Source),
});
export type Shown = typeof Shown.Type;

export const QUESTION = "Why did sign-in tickets grow last week?";

/** The answer and its sources, from the connections: only Linear and GitHub feed this one. */
export const shownOf = (conns: Connections): Shown => {
	const sources = (["linear", "github"] as const).map((tool): Source => {
		const c = conns.find((x) => x.tool === tool);
		const name = tool === "linear" ? "Linear issues" : "GitHub docs";
		const mine = (c?.grants ?? []).filter((g) => g.for === "ask");
		if (c === undefined || c.as === null) return {tool, name, line: "Not connected", read: false};
		if (mine.length === 0)
			return {tool, name, line: "Connected. Nothing picked for ask", read: false};
		return {tool, name, line: mine.map((g) => reachName(g.reach)).join(", "), read: true};
	});
	const granted = conns.flatMap((c) =>
		c.as === null ? [] : c.grants.filter((g) => g.for === "ask").map((g) => reachName(g.reach)),
	);
	const answer = granted.flatMap((place) => {
		const r = READS[place];
		return r === undefined ? [] : [r];
	});
	return {question: QUESTION, answer, sources};
};

const Model = Schema.Struct({conns: ConnectionsSchema});
type Model = typeof Model.Type;

const asker = defineMachine({
	types: {
		model: {} as Model,
		msg: {} as {readonly type: "seen"; readonly conns: Connections},
		ctx: undefined,
	},
	cmds: [],
	init: (loaded): readonly [Model, readonly []] => [loaded ?? {conns: []}, []],
	update: {seen: (_s, m): readonly [Model, readonly []] => [{conns: m.conns}, []]},
});

const options = {ctx: undefined};

export const ask = defineProgram({
	name: "ask",
	description:
		"One question, answered from the Linear issues and repository docs it was granted. Where access is missing it says so in place, with Connect: sent on as the tool wanted, so `ask | connections | pick` opens it. A design study, on a fake. It has a window.",
	inputs: {
		connect: input(Schema.Struct({tool: ToolName, via: Via}), "Connect: send the tool on."),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {
		want: output(Schema.Struct({tool: ToolName}), "The tool ask needs: what connections selects."),
	},
	machines: {
		asker: kind({
			machine: asker,
			state: Model,
			parent: "main",
			options: () => options,
			drawing: () => ({name: "asker", steps: {}}),
			status: (s) => `${s.conns.flatMap((c) => c.grants).length} grants`,
		}),
	},
	view: {machine: "asker", data: Shown, of: (s) => shownOf(s.conns)},
	main: ({serve, send, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const runtime = yield* (yield* run(asker, options)).ready;
			yield* watch("asker", "asker", runtime);
			yield* Stream.runForEach(manager.changes, (conns) =>
				runtime.dispatch({type: "seen", conns}).pipe(Effect.orDie),
			).pipe(Effect.forkScoped);
			yield* serve(
				{connect: (c) => send("want", {tool: c.tool}), quit: () => end},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
