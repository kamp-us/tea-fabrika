import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {QUESTION, READS} from "./ask.ts";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	type Grant,
	PLACES,
	type Place,
	reachName,
	Sees,
	sameReach,
	TOOLS,
	ToolName,
	Via,
} from "./manager.ts";

// Design 2 of the connectors study: connect in context, inside the program that reads.
//
//   tsh> ask
//
// One program. Ask at the moment, list in one place (K8): ask offers to connect a tool only when
// the question needs it, and nothing for the rest. In this round the moment is plain to see: the
// question holds a link from a tool ask can read but this person has not connected. The offer
// says which tool and what connecting gives, with Connect and "Not for me". Connect opens a sheet
// in ask's own tile (layers L4: a sheet belongs to one tile, `Esc` peels it, focus goes back to
// the opener). Picking grants (K2): the sheet closes and the answer fills in place. "Not for me"
// hides that tool's offers for this person from then on. "Reads from", under the answer, is the
// see and undo place (K7) for this program; design 1's `connections` lists every tool.
//
//   /            the question field: type, ↵ asks
//                "What does https://linear.app/acme/issue/SUP-12 say?"   one offer: Linear's
//   c            Connect Linear: the sheet opens on the stand-in sign-in
//   ↵  j ↵       Continue as owner, then pick Support: the answer cites SUP-41, "only you see this"
//   n            Not for me on the offer shown: ask offers that tool no more
//   a            add a source: the sheet asks which tool first
//   d            disconnect the source selected under "Reads from"

/** The tools this design reads: each has a fake to pick from, and a link ask knows. */
const ReadTool = Schema.Literals(["linear", "github", "hubspot"]);
type ReadTool = typeof ReadTool.Type;
const READ_TOOLS = ReadTool.literals;
const isRead = (t: ToolName): t is ReadTool => READ_TOOLS.some((r) => r === t);

/** What each tool reads and how its words go: one row per tool, so no `if` on a tool's name. */
const WHAT = {
	linear: {
		name: "Linear issues",
		unit: "issue",
		kind: "Linear team",
		pick: "Pick a team",
		title: "Pick a Linear team",
		open: "A public team",
		shut: "A private team",
		host: "linear.app",
		link: "a Linear issue",
	},
	github: {
		name: "GitHub docs",
		unit: "file",
		kind: "GitHub folder",
		pick: "Pick a folder",
		title: "Pick a GitHub repository",
		open: "Open to the company",
		shut: "Private",
		host: "github.com",
		link: "a GitHub file",
	},
	hubspot: {
		name: "HubSpot records",
		unit: "record",
		kind: "HubSpot object",
		pick: "Pick an object",
		title: "Pick a HubSpot object",
		open: "Shared with every user",
		shut: "Owned by you",
		host: "app.hubspot.com",
		link: "a HubSpot record",
	},
} as const satisfies Record<
	ReadTool,
	{
		name: string;
		unit: string;
		kind: string;
		pick: string;
		title: string;
		open: string;
		shut: string;
		/** The host a link from this tool has. A subdomain of it counts too. */
		host: string;
		link: string;
	}
>;

/**
 * The tools a question links, each once, in the order its first link comes. Parsed once, when the
 * question is asked. A plain question links nothing: guessing a tool from words needs a
 * classifier, which this round leaves out.
 */
export const linksIn = (text: string): readonly ReadTool[] => {
	const hosts = (text.match(/https?:\/\/\S+/g) ?? []).map((u) =>
		URL.canParse(u) ? new URL(u).hostname : "",
	);
	const tools = hosts.flatMap((h) =>
		READ_TOOLS.filter((t) => h === WHAT[t].host || h.endsWith(`.${WHAT[t].host}`)),
	);
	return [...new Set(tools)];
};

/** Why ask cannot read a linked tool: not signed in, or signed in with nothing picked. */
type Gap = "connect" | "pick";

/** What an offer says and offers, by its gap: one row per gap. */
const GAPS = {
	connect: (t: ReadTool) => ({
		line: `Connect ${TOOLS[t].name} to let ask read the ${TOOLS[t].reads} you pick.`,
		act: `Connect ${TOOLS[t].name}`,
	}),
	pick: (t: ReadTool) => ({
		line: `${TOOLS[t].name} is connected, but ask reads nothing in it yet.`,
		act: WHAT[t].pick,
	}),
} as const satisfies Record<Gap, (t: ReadTool) => {line: string; act: string}>;

/** Where Connect was pressed: focus goes back there (APG dialog; layers L4). */
const Opener = Schema.Literals(["keys", "answer", "add"]);
type Opener = typeof Opener.Type;

/** The sheet's own state: which tool (null: pick one first), which repository, the cursor. */
const Sheet = Schema.Struct({
	tool: Schema.NullOr(ToolName),
	repo: Schema.NullOr(Schema.String),
	cursor: Schema.String,
	opener: Opener,
	/** The tool was chosen in the sheet's first step, so `Esc` goes back to it. */
	chose: Schema.Boolean,
});
type Sheet = typeof Sheet.Type;

/** The question asked last, and the tools its links name, parsed when it was asked. */
const Asked = Schema.Struct({text: Schema.String, links: Schema.Array(ReadTool)});

const Model = Schema.Struct({
	conns: ConnectionsSchema,
	asked: Asked,
	sheet: Schema.NullOr(Sheet),
	/** The source selected under "Reads from": a grant's id. */
	selected: Schema.String,
	said: Schema.NullOr(Schema.String),
	/** Where focus goes when the sheet has closed: a `data-back` in the window, or null for home. */
	back: Schema.NullOr(Schema.String),
});
type Model = typeof Model.Type;

/** What a reader is told about who sees a read: the source's own line (K5). */
const seesLine = (sees: Sees, unit: string) =>
	sees === "project"
		? "The project sees what ask reads."
		: `Only you see it. Share one ${unit} to show the project.`;

export const Part = Schema.TaggedUnion({
	read: {
		tool: ToolName,
		id: Schema.String,
		place: Schema.String,
		says: Schema.String,
		cites: Schema.Array(Schema.String),
		sees: Sees,
	},
	/** The one offer the moment needs (K8): which tool, what connecting gives, and what to press. */
	offer: {tool: ReadTool, name: Schema.String, line: Schema.String, act: Schema.String},
});
export type Part = typeof Part.Type;

export const Source = Schema.Struct({
	id: Schema.String,
	tool: ToolName,
	name: Schema.String,
	line: Schema.String,
	sees: Sees,
});
export type Source = typeof Source.Type;

export const Row = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	line: Schema.String,
	opens: Schema.Boolean,
	granted: Schema.Boolean,
});
export type Row = typeof Row.Type;

export const SheetShown = Schema.TaggedUnion({
	tools: {rows: Schema.Array(Row), cursor: Schema.String},
	signIn: {tool: ToolName, name: Schema.String, only: Schema.String},
	places: {
		tool: ToolName,
		name: Schema.String,
		/** The sheet's title at the tool's top: "Pick a Linear team". */
		title: Schema.String,
		as: Schema.String,
		repo: Schema.NullOr(Schema.String),
		rows: Schema.Array(Row),
		cursor: Schema.String,
		only: Schema.String,
	},
});
export type SheetShown = typeof SheetShown.Type;

export const Shown = Schema.Struct({
	question: Schema.String,
	/** The offers first, then what each granted place says. */
	parts: Schema.Array(Part),
	sources: Schema.Array(Source),
	selected: Schema.String,
	said: Schema.NullOr(Schema.String),
	sheet: Schema.NullOr(SheetShown),
	/** `Esc` in the sheet: back a step, or close it. */
	escape: Schema.Literals(["back", "cancel"]),
	back: Schema.NullOr(Schema.String),
});
export type Shown = typeof Shown.Type;

const mine = (conns: Connections, tool: ToolName): readonly Grant[] => {
	const c = conns.find((x) => x.tool === tool);
	return c === undefined || c.as === null ? [] : c.grants.filter((g) => g.for === "ask");
};

/** Why ask cannot read a tool, or null: it reads some of it. */
const gapOf = (conns: Connections, tool: ReadTool): Gap | null => {
	const c = conns.find((x) => x.tool === tool);
	if (c === undefined || c.as === null) return "connect";
	return mine(conns, tool).length === 0 ? "pick" : null;
};

/** The offers the question asks for (K8): a linked tool ask cannot read, and not declined. */
const offersOf = (conns: Connections, links: readonly ReadTool[]): readonly Part[] =>
	links.flatMap((tool): Part[] => {
		const gap = gapOf(conns, tool);
		const declined = conns.find((x) => x.tool === tool)?.declined ?? null;
		if (gap === null || declined !== null) return [];
		const said = GAPS[gap](tool);
		return [
			{
				_tag: "offer",
				tool,
				name: TOOLS[tool].name,
				line: `Your question links ${WHAT[tool].link}. ${said.line}`,
				act: said.act,
			},
		];
	});

/** What each granted place says, tool by tool. A tool with nothing granted says nothing. */
const readsOf = (conns: Connections): readonly Part[] =>
	READ_TOOLS.flatMap((tool) =>
		mine(conns, tool).map((g): Part => {
			const place = reachName(g.reach);
			const r = READS[place];
			return {
				_tag: "read",
				tool,
				id: g.id,
				place,
				says: r?.says ?? `Nothing in ${place} is about this question.`,
				cites: r === undefined ? [] : r.cites.split(", "),
				sees: g.sees,
			};
		}),
	);

/** "Reads from": every grant ask has, with what it reaches and who sees it. */
const sourcesOf = (conns: Connections): readonly Source[] =>
	READ_TOOLS.flatMap((tool) =>
		mine(conns, tool).map((g): Source => ({
			id: g.id,
			tool,
			name: reachName(g.reach),
			line: `${WHAT[tool].kind}, ${g.sees === "project" ? "open to the company" : "private"}. ${seesLine(g.sees, WHAT[tool].unit)}`,
			sees: g.sees,
		})),
	);

const placesOf = (tool: ToolName, repo: string | null): readonly Place[] => {
	const top: readonly Place[] = PLACES[tool];
	return repo === null ? top : (top.find((p) => p.name === repo)?.inside ?? []);
};

/** A place's line in the sheet: its size, then who will see what is read, before it is picked. */
const placeLine = (tool: ReadTool, p: Place) => {
	if (p.reach === null)
		return `${p.detail}. ${p.sees === "project" ? "Everyone at acme can read it" : "A private repository"}`;
	return p.sees === "project"
		? `${p.detail}. ${WHAT[tool].open}: the project will see what ask reads`
		: `${p.detail}. ${WHAT[tool].shut}: only you will see it`;
};

const rowsOf = (conns: Connections, sheet: Sheet): readonly Row[] => {
	const tool = sheet.tool;
	if (tool === null || !isRead(tool))
		return READ_TOOLS.map((t) => {
			const c = conns.find((x) => x.tool === t);
			const reads = `${TOOLS[t].reads[0]?.toUpperCase()}${TOOLS[t].reads.slice(1)}`;
			return {
				id: t,
				name: TOOLS[t].name,
				line:
					c === undefined || c.as === null
						? `${reads}. Not connected`
						: `${reads}. Signed in as ${c.as}`,
				opens: true,
				granted: mine(conns, t).length > 0,
			};
		});
	const has = (reach: Place["reach"]) =>
		reach !== null && mine(conns, tool).some((g) => sameReach(g.reach, reach));
	return placesOf(tool, sheet.repo).map((p) => ({
		id: p.name,
		name: p.name,
		line: placeLine(tool, p),
		opens: p.reach === null,
		granted: p.reach === null ? p.inside.some((q) => has(q.reach)) : has(p.reach),
	}));
};

const cursorOf = (rows: readonly Row[], cursor: string) =>
	rows.some((r) => r.id === cursor) ? cursor : (rows[0]?.id ?? "");

const sheetOf = (conns: Connections, sheet: Sheet): SheetShown => {
	const rows = rowsOf(conns, sheet);
	const tool = sheet.tool;
	if (tool === null || !isRead(tool))
		return {_tag: "tools", rows, cursor: cursorOf(rows, sheet.cursor)};
	const words = TOOLS[tool];
	const as = conns.find((c) => c.tool === tool)?.as ?? null;
	if (as === null) return {_tag: "signIn", tool, name: words.name, only: words.only};
	return {
		_tag: "places",
		tool,
		name: words.name,
		title: WHAT[tool].title,
		as,
		repo: sheet.repo,
		rows,
		cursor: cursorOf(rows, sheet.cursor),
		only: words.only,
	};
};

export const shownOf = (s: Model): Shown => {
	const sources = sourcesOf(s.conns);
	const sheet = s.sheet;
	const deeper = sheet !== null && (sheet.repo !== null || (sheet.chose && sheet.tool !== null));
	return {
		question: s.asked.text,
		parts: [...offersOf(s.conns, s.asked.links), ...readsOf(s.conns)],
		sources,
		selected: sources.some((x) => x.id === s.selected) ? s.selected : (sources[0]?.id ?? ""),
		said: s.said,
		sheet: sheet === null ? null : sheetOf(s.conns, sheet),
		escape: deeper ? "back" : "cancel",
		back: s.back,
	};
};

type Msg =
	| {readonly type: "seen"; readonly conns: Connections}
	| {readonly type: "asked"; readonly text: string}
	| {readonly type: "open"; readonly tool: ToolName | null; readonly opener: Opener}
	| {readonly type: "close"; readonly back: string | null; readonly select: string | null}
	| {readonly type: "tool"; readonly tool: ToolName}
	| {readonly type: "repo"; readonly repo: string | null}
	| {readonly type: "cursor"; readonly row: string}
	| {readonly type: "move"; readonly delta: number}
	| {readonly type: "select"; readonly source: string}
	| {readonly type: "said"; readonly text: string | null};

type Step = readonly [Model, readonly []];

/** Move a cursor through rows by `delta`, held at both ends. */
const step = (ids: readonly string[], at: string, delta: number) => {
	const i = Math.max(0, ids.indexOf(at));
	return ids[Math.min(ids.length - 1, Math.max(0, i + delta))] ?? at;
};

const asker = defineMachine({
	types: {model: {} as Model, msg: {} as Msg, ctx: undefined},
	cmds: [],
	init: (loaded): Step => [
		loaded ?? {
			conns: [],
			asked: {text: QUESTION, links: []},
			sheet: null,
			selected: "",
			said: null,
			back: null,
		},
		[],
	],
	update: {
		seen: (s, m): Step => [{...s, conns: m.conns}, []],
		asked: (s, m): Step => [{...s, asked: {text: m.text, links: linksIn(m.text)}, said: null}, []],
		open: (s, m): Step => [
			{
				...s,
				sheet: {tool: m.tool, repo: null, cursor: "", opener: m.opener, chose: false},
				said: null,
				back: null,
			},
			[],
		],
		close: (s, m): Step => [
			{...s, sheet: null, back: m.back, selected: m.select ?? s.selected},
			[],
		],
		tool: (s, m): Step => [
			s.sheet === null ? s : {...s, sheet: {...s.sheet, tool: m.tool, cursor: "", chose: true}},
			[],
		],
		repo: (s, m): Step => [
			s.sheet === null
				? s
				: {
						...s,
						sheet: {...s.sheet, repo: m.repo, cursor: m.repo === null ? (s.sheet.repo ?? "") : ""},
					},
			[],
		],
		cursor: (s, m): Step => [s.sheet === null ? s : {...s, sheet: {...s.sheet, cursor: m.row}}, []],
		move: (s, m): Step => {
			if (s.sheet === null) {
				const ids = sourcesOf(s.conns).map((x) => x.id);
				return [{...s, selected: step(ids, shownOf(s).selected, m.delta), said: null}, []];
			}
			const rows = rowsOf(s.conns, s.sheet);
			const at = cursorOf(rows, s.sheet.cursor);
			const to = step(
				rows.map((r) => r.id),
				at,
				m.delta,
			);
			return [{...s, sheet: {...s.sheet, cursor: to}}, []];
		},
		select: (s, m): Step => [{...s, selected: m.source, said: null}, []],
		said: (s, m): Step => [{...s, said: m.text}, []],
	},
});

const options = {ctx: undefined};

/** The person signing in: made up. A real build reads it from the host's Author. */
const WHO = "owner";

/** Where focus goes when the sheet closes. A grant removes the answer's Connect, so its new text. */
const backTo = (opener: Opener, tool: ToolName | null, granted: boolean) => {
	if (opener === "add") return "add";
	if (opener === "answer" && tool !== null) return granted ? `answer:${tool}` : `connect:${tool}`;
	return null;
};

export const ask = defineProgram({
	name: "ask",
	description:
		"One question, answered from the Linear issues, repository docs and HubSpot records it was granted. A link in the question from a tool it cannot read yet brings one offer, Connect or Not for me, and nothing for the rest; Connect opens a sheet in ask's own tile: sign in, pick, and the answer fills in. Reads from lists each source, who sees it, and Disconnect. A design study (design 2), on a fake. It has a window.",
	inputs: {
		ask: input(
			Schema.Struct({text: Schema.String}),
			"Ask a question. A link in it from a tool ask cannot read yet brings that tool's offer.",
		),
		connect: input(
			Schema.Struct({tool: Schema.NullOr(ToolName), opener: Opener, via: Via}),
			"Open the sheet: on one tool, or (null) asking which tool first.",
		),
		decline: input(
			Schema.Struct({tool: ToolName, via: Via}),
			"Not for me: ask offers this tool no more, for this person. A person only.",
			{personOnly: true},
		),
		signIn: input(
			Schema.Struct({tool: ToolName, via: Via}),
			"The stand-in sign-in: records the person, and nothing else. A person only.",
			{personOnly: true},
		),
		press: input(
			Schema.Struct({row: Schema.String, via: Via}),
			"In the sheet: choose a tool, open a repository, or pick a place, which grants. A person only.",
			{personOnly: true},
		),
		move: input(
			Schema.Struct({delta: Schema.Int}),
			"Move the sheet's cursor, or the selected source.",
		),
		escape: input(Schema.Struct({via: Via}), "Back a step in the sheet, or close it."),
		select: input(Schema.Struct({source: Schema.String}), "Select a source under Reads from."),
		disconnect: input(
			Schema.Struct({source: Schema.String, via: Via}),
			"Stop reading one source. A person only.",
			{personOnly: true},
		),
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
			status: (s) => (s.sheet === null ? `${sourcesOf(s.conns).length} sources` : "sheet"),
		}),
	},
	view: {machine: "asker", data: Shown, of: shownOf},
	main: ({serve, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const runtime = yield* (yield* run(asker, options)).ready;
			yield* watch("asker", "asker", runtime);
			const tell = (msg: Msg) => runtime.dispatch(msg).pipe(Effect.orDie);
			yield* Stream.runForEach(manager.changes, (conns) => tell({type: "seen", conns})).pipe(
				Effect.forkScoped,
			);
			const press = (row: string, via: Via) =>
				Effect.gen(function* () {
					const s = runtime.getState();
					const sheet = s.sheet;
					if (sheet === null) return;
					if (sheet.tool === null) {
						const tool = READ_TOOLS.find((t) => t === row);
						return tool === undefined ? undefined : yield* tell({type: "tool", tool});
					}
					const tool = sheet.tool;
					const place = placesOf(tool, sheet.repo).find((p) => p.name === row);
					if (place === undefined) return;
					yield* tell({type: "cursor", row});
					if (place.reach === null) return yield* tell({type: "repo", repo: place.name});
					const reach = place.reach;
					const where = sheet.repo === null ? place.name : `${sheet.repo}/${place.name}`;
					// Picking is granting (K2); a place ask already reads is left as it is.
					yield* manager.grant({tool, reach, for: "ask", by: WHO, via});
					const made = mine(yield* manager.now, tool).find((g) => sameReach(g.reach, reach));
					yield* tell({
						type: "close",
						back: backTo(sheet.opener, tool, true),
						select: made?.id ?? null,
					});
					yield* tell({
						type: "said",
						text: `ask reads ${where} now. ${made?.sees === "project" ? "The project sees what it reads." : "Only you see it."}`,
					});
				});
			const escape = Effect.gen(function* () {
				const sheet = runtime.getState().sheet;
				if (sheet === null) return;
				if (sheet.repo !== null) return yield* tell({type: "repo", repo: null});
				if (sheet.chose && sheet.tool !== null)
					return yield* tell({type: "open", tool: null, opener: sheet.opener});
				yield* tell({type: "close", back: backTo(sheet.opener, sheet.tool, false), select: null});
			});
			const disconnect = (id: string) =>
				Effect.gen(function* () {
					const source = sourcesOf(runtime.getState().conns).find((x) => x.id === id);
					if (source === undefined) return;
					yield* manager.revoke(id);
					yield* tell({type: "said", text: `ask no longer reads ${source.name}.`});
				});
			const decline = (tool: ToolName, via: Via) =>
				Effect.gen(function* () {
					yield* manager.decline(tool, WHO, via);
					yield* tell({
						type: "said",
						text: `ask will not offer ${TOOLS[tool].name} again. Connections lists every tool.`,
					});
				});
			yield* serve(
				{
					ask: (q) => tell({type: "asked", text: q.text}),
					connect: (c) =>
						tell({
							type: "open",
							tool: c.tool !== null && isRead(c.tool) ? c.tool : null,
							opener: c.opener,
						}),
					decline: (d) => decline(d.tool, d.via),
					signIn: (v) => manager.signIn(v.tool, WHO),
					press: (p) => press(p.row, p.via),
					move: (m) => tell({type: "move", delta: m.delta}),
					escape: () => escape,
					select: (v) => tell({type: "select", source: v.source}),
					disconnect: (d) => disconnect(d.source),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
