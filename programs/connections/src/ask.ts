import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind, output} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	reachName,
	TOOLS,
	ToolName,
	Via,
} from "./manager.ts";
import {Show} from "./reads.ts";

// The program that reads: one question, answered from what it was granted. Kept small, since the
// study is about granting, not answering. The answer is made up, from the fake's places.
//
//   tsh> ask | reads
//   ask: Linear not read: "Linear issues would show here", and r, Add Linear to ask's reads
//   open {tool: "linear"}   sent down the pipe as show: reads opens ask, adding Linear
//   (Support picked in reads)   the answer now cites SUP-41, SUP-44 and SUP-47, and says only you
//                               see that line, since Support is a private team (K5)

/** The made-up reads: what each granted place gives the answer. */
const READS: Readonly<Record<string, {readonly cites: string; readonly says: string}>> = {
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
};

export const Source = Schema.Struct({
	tool: ToolName,
	name: Schema.String,
	/** What is read, or why nothing is: "ask may read no Linear team yet". */
	line: Schema.String,
	read: Schema.Boolean,
});
export type Source = typeof Source.Type;

export const Shown = Schema.Struct({
	question: Schema.String,
	/** `mine`: read from a private source, so only the person sees this line (K5). */
	answer: Schema.Array(
		Schema.Struct({says: Schema.String, cites: Schema.String, mine: Schema.Boolean}),
	),
	sources: Schema.Array(Source),
});
export type Shown = typeof Shown.Type;

const QUESTION = "Why did sign-in tickets grow last week?";

/** The answer and its sources, from the connections: only Linear and GitHub feed this one. */
export const shownOf = (conns: Connections): Shown => {
	const sources = (["linear", "github"] as const).map((tool): Source => {
		const c = conns.find((x) => x.tool === tool);
		const name = tool === "linear" ? "Linear issues" : "GitHub docs";
		const mine = (c?.grants ?? []).filter((g) => g.for === "ask");
		if (mine.length === 0)
			return {
				tool,
				name,
				line: `ask may read no ${TOOLS[tool].name} ${TOOLS[tool].place} yet`,
				read: false,
			};
		return {tool, name, line: mine.map((g) => reachName(g.reach)).join(", "), read: true};
	});
	const granted = conns.flatMap((c) => c.grants.filter((g) => g.for === "ask"));
	const answer = granted.flatMap((g) => {
		const r = READS[reachName(g.reach)];
		return r === undefined ? [] : [{...r, mine: g.sees === "me"}];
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
		"One question, answered from the Linear issues and repository docs it may read. Where a source is missing it says so in place, with a key that opens ask's own reads, adding that tool: `ask | reads`. A design study, on a fake. It has a window.",
	inputs: {
		open: input(Schema.Struct({tool: ToolName, via: Via}), "Open ask's reads, adding this tool."),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {
		show: output(Show, "ask, with the tool to add: what reads opens."),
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
				{
					open: (o) => send("show", {_tag: "program", program: "ask", tool: o.tool}),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
