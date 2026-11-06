import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {COPIED, Copied, lineFor} from "./lines.ts";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	reachName,
	Sees,
	ToolName,
} from "./manager.ts";

// The program that reads: one question, answered from what it was granted. Kept small, since the
// study is about connecting, not answering. The answer is made up, from the fake's places.
//
//   tsh> ask
//   ask: Linear not connected: "Linear issues would show here. Not connected." and the line
//        `connect --to linear | pick`; y copies it, to paste at a tsh prompt
//   (Support picked in pick)   the answer now cites SUP-41, SUP-44 and SUP-47: only you see it
//
// Why a line to copy and not a Connect that runs it: today's app gives a program no way to type
// into another tile's prompt or to open a tile, and the palette runs only the desk's commands
// (apps/fabrika/src/window/frame.tsx CommandPalette; apps/fabrika/src/desk/keys.ts Does).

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
	/** What is read, or why nothing is: "Not connected", "Nothing picked for ask". */
	line: Schema.String,
	read: Schema.Boolean,
	/** The line that would fix it, when nothing is read. */
	fix: Schema.NullOr(Schema.String),
});
export type Source = typeof Source.Type;

export const Shown = Schema.Struct({
	question: Schema.String,
	answer: Schema.Array(Schema.Struct({says: Schema.String, cites: Schema.String, sees: Sees})),
	sources: Schema.Array(Source),
	said: Schema.NullOr(Schema.String),
});
export type Shown = typeof Shown.Type;

const QUESTION = "Why did sign-in tickets grow last week?";

/** The answer and its sources, from the connections: only Linear and GitHub feed this one. */
export const shownOf = (conns: Connections, said: string | null): Shown => {
	const sources = (["linear", "github"] as const).map((tool): Source => {
		const c = conns.find((x) => x.tool === tool);
		const name = tool === "linear" ? "Linear issues" : "GitHub docs";
		const mine = (c?.grants ?? []).filter((g) => g.for === "ask");
		const fix = lineFor.connect(tool);
		if (c === undefined || c.as === null)
			return {tool, name, line: "Not connected", read: false, fix};
		if (mine.length === 0)
			return {tool, name, line: "Connected. Nothing picked for ask", read: false, fix};
		return {
			tool,
			name,
			line: mine.map((g) => reachName(g.reach)).join(", "),
			read: true,
			fix: null,
		};
	});
	const answer = conns.flatMap((c) =>
		c.as === null
			? []
			: c.grants
					.filter((g) => g.for === "ask")
					.flatMap((g) => {
						const r = READS[reachName(g.reach)];
						return r === undefined ? [] : [{...r, sees: g.sees}];
					}),
	);
	return {question: QUESTION, answer, sources, said};
};

const Model = Schema.Struct({conns: ConnectionsSchema, said: Schema.NullOr(Schema.String)});
type Model = typeof Model.Type;

type Msg =
	| {readonly type: "seen"; readonly conns: Connections}
	| {readonly type: "said"; readonly text: string | null};

const asker = defineMachine({
	types: {model: {} as Model, msg: {} as Msg, ctx: undefined},
	cmds: [],
	init: (loaded): readonly [Model, readonly []] => [loaded ?? {conns: [], said: null}, []],
	update: {
		seen: (s, m): readonly [Model, readonly []] => [{...s, conns: m.conns}, []],
		said: (s, m): readonly [Model, readonly []] => [{...s, said: m.text}, []],
	},
});

const options = {ctx: undefined};

export const ask = defineProgram({
	name: "ask",
	description:
		"One question, answered from the Linear issues and repository docs it was granted. Where access is missing it says so in place, with the line that connects it, `connect --to linear | pick`, for y to copy. A design study, on a fake. It has a window.",
	inputs: {
		copied: input(Copied, "The window put a missing source's line on the clipboard."),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {},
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
	view: {machine: "asker", data: Shown, of: (s) => shownOf(s.conns, s.said)},
	main: ({serve, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const runtime = yield* (yield* run(asker, options)).ready;
			yield* watch("asker", "asker", runtime);
			const tell = (msg: Msg) => runtime.dispatch(msg).pipe(Effect.orDie);
			yield* Stream.runForEach(manager.changes, (conns) =>
				tell({type: "seen", conns}).pipe(
					// A source that changed is the person's answer to the copy: the hint has done its job.
					Effect.andThen(tell({type: "said", text: null})),
				),
			).pipe(Effect.forkScoped);
			yield* serve(
				{copied: () => tell({type: "said", text: COPIED}), quit: () => end},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
