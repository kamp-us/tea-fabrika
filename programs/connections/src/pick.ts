import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, flag, input, kind} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {Account} from "./connect.ts";
import {COPIED, Copied, lineFor} from "./lines.ts";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	PLACES,
	type Place,
	placeNamed,
	type Reach,
	reachName,
	Sees,
	sameReach,
	TOOLS,
	ToolName,
	Via,
} from "./manager.ts";

// Pick what ask may read in one tool: the second half of `connect --to linear | pick`.
//
//   account {tool: "linear", as: "owner"}   from connect: Linear's teams show
//   press {row: "Support"}     ↵ or Space: ask may read Support now (picking is granting, K2).
//                              Support is private, so only you see what ask reads from it (K5)
//   press {row: "Support"}     again: the grant ends
//   press {row: "acme/docs"}   on GitHub, a repository opens its folders; Esc goes back
//
//   tsh> connect --to linear | pick --team Platform        the same pick, typed: saved, it runs again
//   tsh> connect --to github | pick --folder acme/web/docs/
//
// Each pick says the line that does the same, and `y` copies it. It grants for one program,
// `ask`, the reader this study has. Which program a grant is for comes from the app's wiring in a
// real build (K3), never from the program reading.

const FOR = "ask";
/** The person picking: made up. A real build reads it from the host's Author. */
const WHO = "owner";

/** What the last press did, in words, and the line that does the same. */
export const Said = Schema.Struct({text: Schema.String, line: Schema.NullOr(Schema.String)});
export type Said = typeof Said.Type;

export const Model = Schema.Struct({
	conns: ConnectionsSchema,
	tool: Schema.NullOr(ToolName),
	repo: Schema.NullOr(Schema.String),
	cursor: Schema.String,
	said: Schema.NullOr(Said),
});
export type Model = typeof Model.Type;

export const PlaceRow = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	/** The place in full, as a line names it: `Support`, `acme/web/docs/`. */
	full: Schema.String,
	detail: Schema.String,
	opens: Schema.Boolean,
	granted: Schema.Boolean,
	/** Who would see what ask reads from it: the source's own visibility (K5). */
	sees: Sees,
});
export type PlaceRow = typeof PlaceRow.Type;

export const Shown = Schema.TaggedUnion({
	empty: {line: Schema.String},
	none: {name: Schema.String},
	signIn: {name: Schema.String, line: Schema.String},
	places: {
		tool: ToolName,
		name: Schema.String,
		as: Schema.String,
		repo: Schema.NullOr(Schema.String),
		rows: Schema.Array(PlaceRow),
		cursor: Schema.String,
		only: Schema.String,
		said: Schema.NullOr(Said),
	},
});
export type Shown = typeof Shown.Type;

/** The places shown now: the tool's, or one repository's folders. */
const placesOf = (tool: ToolName, repo: string | null): readonly Place[] => {
	const top: readonly Place[] = PLACES[tool];
	return repo === null ? top : (top.find((p) => p.name === repo)?.inside ?? []);
};

/** A place's own words: a team's visibility in Linear's, a repository's in GitHub's. */
const visibilityWord = (tool: ToolName, p: Place) =>
	p.reach !== null && p.reach._tag === "folder"
		? null
		: tool === "linear"
			? p.visibility === "public"
				? "Public team"
				: "Private team"
			: p.visibility === "public"
				? "Everyone at acme reads it"
				: "Private repository";

const rowsOf = (s: Model): readonly PlaceRow[] => {
	const tool = s.tool;
	if (tool === null) return [];
	const grants = s.conns.find((c) => c.tool === tool)?.grants ?? [];
	const has = (reach: Reach | null) =>
		reach !== null && grants.some((g) => g.for === FOR && sameReach(g.reach, reach));
	return placesOf(tool, s.repo).map((p) => {
		const granted = p.reach === null ? p.inside.some((q) => has(q.reach)) : has(p.reach);
		const word = visibilityWord(tool, p);
		return {
			id: p.name,
			name: p.name,
			full: p.reach === null ? p.name : reachName(p.reach),
			detail: [p.detail, word, granted ? (p.reach === null ? "Some picked" : "Picked") : null]
				.filter((w) => w !== null)
				.join(". "),
			opens: p.reach === null,
			granted,
			sees: p.visibility === "public" ? "project" : "me",
		};
	});
};

export const shownOf = (s: Model): Shown => {
	if (s.tool === null) return {_tag: "empty", line: lineFor.connect("linear")};
	const words = TOOLS[s.tool];
	if (PLACES[s.tool].length === 0) return {_tag: "none", name: words.name};
	const as = s.conns.find((c) => c.tool === s.tool)?.as ?? null;
	if (as === null) return {_tag: "signIn", name: words.name, line: lineFor.connect(s.tool)};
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
	| {readonly type: "tool"; readonly tool: ToolName}
	| {readonly type: "move"; readonly delta: number}
	| {readonly type: "cursor"; readonly row: string}
	| {readonly type: "repo"; readonly repo: string | null}
	| {readonly type: "said"; readonly said: Said | null};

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
		tool: (s, m): Step => [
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
		said: (s, m): Step => [{...s, said: m.said}, []],
	},
});

const options = {ctx: undefined};

/**
 * What a grant says. Who sees what it reads is said once, under the list, for the row the cursor
 * is on: round 1 said it twice, here too.
 */
const grantedWords = (reach: Reach) => `ask may read ${reachName(reach)} now`;

export const pick = defineProgram({
	name: "pick",
	description:
		"Pick what ask may read in one tool: a Linear team, or a GitHub repository's folder. Picking is granting. Takes the account connect sends: `connect --to linear | pick`. `--team` or `--folder` picks one as the line runs. A design study, on a fake. It has a window.",
	flags: {
		team: flag(
			Schema.UndefinedOr(Schema.String),
			"A Linear team to pick as the account comes: `--team Support`.",
		),
		folder: flag(
			Schema.UndefinedOr(Schema.String),
			"A repository's folder to pick as the account comes: `--folder acme/web/docs/`.",
		),
	},
	inputs: {
		account: input(Account, "The account signed in: what connect sends. Its places show."),
		press: input(
			Schema.Struct({row: Schema.String, via: Via}),
			"Pick or unpick a place, or open a repository. A person only.",
			{personOnly: true},
		),
		move: input(Schema.Struct({delta: Schema.Int}), "Move the cursor by rows."),
		back: input(Schema.Struct({via: Via}), "Out of a repository, back to the list."),
		copied: input(Copied, "The window put the last press's line on the clipboard."),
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
	main: ({flags, serve, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const runtime = yield* (yield* run(picker, options)).ready;
			yield* watch("picker", "picker", runtime);
			const tell = (msg: Msg) => runtime.dispatch(msg).pipe(Effect.orDie);
			yield* Stream.runForEach(manager.changes, (conns) => tell({type: "seen", conns})).pipe(
				Effect.forkScoped,
			);
			const grant = (tool: ToolName, reach: Reach, via: Via) =>
				Effect.gen(function* () {
					yield* manager.grant({tool, reach, for: FOR, by: WHO, via});
					yield* tell({
						type: "said",
						said: {text: grantedWords(reach), line: lineFor.pick(tool, reach)},
					});
				});
			// The account came: show its places, and pick the one the line named, if it named one.
			const account = (a: Account) =>
				Effect.gen(function* () {
					yield* tell({type: "tool", tool: a.tool});
					const named = a.tool === "linear" ? flags.team : flags.folder;
					if (named === undefined) return;
					const p = placeNamed(a.tool, named);
					if (p === undefined || p.reach === null)
						return yield* tell({
							type: "said",
							said: {text: `${TOOLS[a.tool].name} has no ${named} to pick`, line: null},
						});
					// A folder opens its repository first; opening one moves the cursor, so it comes after.
					if (p.reach._tag === "folder") yield* tell({type: "repo", repo: p.reach.repo});
					yield* tell({type: "cursor", row: p.name});
					yield* grant(a.tool, p.reach, "line");
				});
			const press = (row: string, via: Via) =>
				Effect.gen(function* () {
					const s = runtime.getState();
					const tool = s.tool;
					if (tool === null) return;
					const place = placesOf(tool, s.repo).find((p) => p.name === row);
					if (place === undefined) return;
					yield* tell({type: "cursor", row});
					if (place.reach === null) return yield* tell({type: "repo", repo: place.name});
					const reach = place.reach;
					const had = s.conns
						.find((c) => c.tool === tool)
						?.grants.find((g) => g.for === FOR && sameReach(g.reach, reach));
					if (had !== undefined) {
						yield* manager.revoke(had.id);
						return yield* tell({
							type: "said",
							said: {text: `ask no longer reads ${reachName(reach)}`, line: lineFor.revoke(had.id)},
						});
					}
					yield* grant(tool, reach, via);
				});
			yield* serve(
				{
					account,
					press: (p) => press(p.row, p.via),
					move: (m) => tell({type: "move", delta: m.delta}),
					back: () => tell({type: "repo", repo: null}),
					copied: (c) => tell({type: "said", said: {text: COPIED, line: c.line}}),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
