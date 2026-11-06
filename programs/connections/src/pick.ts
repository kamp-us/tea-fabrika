import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	PLACES,
	type Place,
	sameReach,
	TOOLS,
	ToolName,
	Via,
} from "./manager.ts";

// Pick what one program may read, in one tool: the second half of `connections | pick`.
//
//   want {tool: "linear"}      from the pipe: Linear not signed in, so the stand-in sign-in
//   signIn {tool: "linear"}    ↵ on "Continue as owner": recorded as owner, and the teams show
//   press {row: "Platform"}    ↵ or Space: ask may read Platform now (picking is granting, K2)
//   press {row: "Platform"}    again: the grant ends
//   press {row: "acme/docs"}   on GitHub, a repository opens its folders; Esc goes back
//
// It grants for one program, `ask`, the reader this study has. Which program a grant is for
// comes from the app's wiring in a real build (K3), never from the program reading.

const FOR = "ask";
/** The person signing in: made up. A real build reads it from the host's Author. */
const WHO = "owner";

export const Model = Schema.Struct({
	conns: ConnectionsSchema,
	tool: Schema.NullOr(ToolName),
	repo: Schema.NullOr(Schema.String),
	cursor: Schema.String,
	said: Schema.NullOr(Schema.String),
});
export type Model = typeof Model.Type;

export const PlaceRow = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	detail: Schema.String,
	opens: Schema.Boolean,
	granted: Schema.Boolean,
});
export type PlaceRow = typeof PlaceRow.Type;

export const Shown = Schema.TaggedUnion({
	empty: {},
	none: {name: Schema.String},
	signIn: {tool: ToolName, name: Schema.String, only: Schema.String},
	places: {
		tool: ToolName,
		name: Schema.String,
		as: Schema.String,
		repo: Schema.NullOr(Schema.String),
		rows: Schema.Array(PlaceRow),
		cursor: Schema.String,
		only: Schema.String,
		said: Schema.NullOr(Schema.String),
	},
});
export type Shown = typeof Shown.Type;

/** The places shown now: the tool's, or one repository's folders. */
const placesOf = (tool: ToolName, repo: string | null): readonly Place[] => {
	const top: readonly Place[] = PLACES[tool];
	return repo === null ? top : (top.find((p) => p.name === repo)?.inside ?? []);
};

const rowsOf = (s: Model): readonly PlaceRow[] => {
	if (s.tool === null) return [];
	const grants = s.conns.find((c) => c.tool === s.tool)?.grants ?? [];
	const has = (reach: Place["reach"]) =>
		reach !== null && grants.some((g) => g.for === FOR && sameReach(g.reach, reach));
	return placesOf(s.tool, s.repo).map((p) => ({
		id: p.name,
		name: p.name,
		detail: p.detail,
		opens: p.reach === null,
		// A repository counts as picked when any folder in it is.
		granted: p.reach === null ? p.inside.some((q) => has(q.reach)) : has(p.reach),
	}));
};

export const shownOf = (s: Model): Shown => {
	if (s.tool === null) return {_tag: "empty"};
	const words = TOOLS[s.tool];
	if (PLACES[s.tool].length === 0) return {_tag: "none", name: words.name};
	const as = s.conns.find((c) => c.tool === s.tool)?.as ?? null;
	if (as === null) return {_tag: "signIn", tool: s.tool, name: words.name, only: words.only};
	const rows = rowsOf(s);
	return {
		_tag: "places",
		tool: s.tool,
		name: words.name,
		as,
		repo: s.repo,
		rows,
		cursor: rows.some((r) => r.id === s.cursor) ? s.cursor : (rows[0]?.id ?? ""),
		only: words.only,
		said: s.said,
	};
};

type Msg =
	| {readonly type: "seen"; readonly conns: Connections}
	| {readonly type: "want"; readonly tool: ToolName}
	| {readonly type: "move"; readonly delta: number}
	| {readonly type: "cursor"; readonly row: string}
	| {readonly type: "repo"; readonly repo: string | null}
	| {readonly type: "said"; readonly text: string | null};

type Step = readonly [Model, readonly []];
const picker = defineMachine({
	types: {model: {} as Model, msg: {} as Msg, ctx: undefined},
	cmds: [],
	init: (loaded): Step => [
		loaded ?? {conns: [], tool: null, repo: null, cursor: "", said: null},
		[],
	],
	update: {
		seen: (s, m): Step => [{...s, conns: m.conns}, []],
		want: (s, m): Step => [
			m.tool === s.tool ? s : {...s, tool: m.tool, repo: null, cursor: "", said: null},
			[],
		],
		move: (s, m): Step => {
			const rows = rowsOf(s);
			const at = Math.max(
				0,
				rows.findIndex((r) => r.id === s.cursor),
			);
			const to = rows[Math.min(rows.length - 1, Math.max(0, at + m.delta))];
			return [{...s, cursor: to?.id ?? s.cursor, said: null}, []];
		},
		cursor: (s, m): Step => [{...s, cursor: m.row}, []],
		repo: (s, m): Step => [
			{...s, repo: m.repo, cursor: m.repo === null ? (s.repo ?? "") : "", said: null},
			[],
		],
		said: (s, m): Step => [{...s, said: m.text}, []],
	},
});

const options = {ctx: undefined};

export const pick = defineProgram({
	name: "pick",
	description:
		"Pick what ask may read in one tool: a Linear team, or a GitHub repository's folder. Picking is granting. Signs in first, with a stand-in. Follows the tool a pipe sends it. A design study, on a fake. It has a window.",
	inputs: {
		want: input(Schema.Struct({tool: ToolName}), "The tool to pick in: what connections sends."),
		signIn: input(
			Schema.Struct({tool: ToolName, via: Via}),
			"The stand-in sign-in: records the person, and nothing else. A person only.",
			{personOnly: true},
		),
		press: input(
			Schema.Struct({row: Schema.String, via: Via}),
			"Pick or unpick a place, or open a repository. A person only.",
			{personOnly: true},
		),
		move: input(Schema.Struct({delta: Schema.Int}), "Move the cursor by rows."),
		back: input(Schema.Struct({via: Via}), "Out of a repository, back to the list."),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {},
	machines: {
		picker: kind({
			machine: picker,
			state: Model,
			parent: "main",
			options: () => options,
			drawing: () => ({name: "picker", steps: {}}),
			status: (s) => s.tool ?? "waiting",
		}),
	},
	view: {machine: "picker", data: Shown, of: shownOf},
	main: ({serve, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const runtime = yield* (yield* run(picker, options)).ready;
			yield* watch("picker", "picker", runtime);
			const tell = (msg: Msg) => runtime.dispatch(msg).pipe(Effect.orDie);
			yield* Stream.runForEach(manager.changes, (conns) => tell({type: "seen", conns})).pipe(
				Effect.forkScoped,
			);
			const press = (row: string, via: Via) =>
				Effect.gen(function* () {
					const s = runtime.getState();
					if (s.tool === null) return;
					const place = placesOf(s.tool, s.repo).find((p) => p.name === row);
					if (place === undefined) return;
					yield* tell({type: "cursor", row});
					if (place.reach === null) return yield* tell({type: "repo", repo: place.name});
					const reach = place.reach;
					const had = s.conns
						.find((c) => c.tool === s.tool)
						?.grants.find((g) => g.for === FOR && sameReach(g.reach, reach));
					const where = s.repo === null ? place.name : `${s.repo}/${place.name}`;
					if (had !== undefined) {
						yield* manager.revoke(had.id);
						return yield* tell({type: "said", text: `ask no longer reads ${where}`});
					}
					yield* manager.grant({tool: s.tool, reach, for: FOR, by: WHO, via});
					yield* tell({type: "said", text: `ask may read ${where} now`});
				});
			yield* serve(
				{
					want: (w) => tell({type: "want", tool: w.tool}),
					signIn: (v) => manager.signIn(v.tool, WHO),
					press: (p) => press(p.row, p.via),
					move: (m) => tell({type: "move", delta: m.delta}),
					back: () => tell({type: "repo", repo: null}),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
