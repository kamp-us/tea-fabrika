import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	type Grant,
	PLACES,
	type Place,
	PROGRAMS,
	reachName,
	SEES,
	type Sees,
	sameReach,
	TOOLS,
	ToolName,
	Via,
} from "./manager.ts";

// Design 4 of the connectors study: what one program may read, as Notion's "Add connections" on
// one page, or Android's permissions on one app. The second half of `installed | reads`.
//
//   show {_tag: "program", program: "ask", tool: null}   ask's sources, and "Add a source"
//   press {row: "add"}                                    the tools ask asks for: Linear, GitHub
//   press {row: "tool:linear"}                            not signed in: the stand-in sign-in
//   signIn {tool: "linear"}                               signed in: Linear's teams
//   press {row: "Support"}                                ask may read Support now, and no other
//                                                         program may (picking is granting, K2);
//                                                         only you see it, as Support is private (K5)
//   remove {row: "grant:g3"}                              that grant ends
//   show {_tag: "all"}                                    every program's sources, and each
//                                                         sign-in with Sign out (K7)
//
// The question the screen answers is "what can this program see", not "what is connected".

/**
 * What reads is asked to show: one program (with a tool to add, when ask's own "Add Linear" sent
 * it), or every program. What `installed` and `ask` send down the pipe.
 */
export const Show = Schema.TaggedUnion({
	program: {program: Schema.String, tool: Schema.NullOr(ToolName)},
	all: {},
});
export type Show = typeof Show.Type;

/** Where the window is: nothing yet, every program, one program, or adding a source to one. */
export const Where = Schema.TaggedUnion({
	empty: {},
	all: {},
	program: {program: Schema.String},
	tools: {program: Schema.String},
	add: {program: Schema.String, tool: ToolName, repo: Schema.NullOr(Schema.String)},
});
export type Where = typeof Where.Type;

export const Model = Schema.Struct({
	conns: ConnectionsSchema,
	where: Where,
	/** Opened from All programs: back goes there. */
	fromAll: Schema.Boolean,
	cursor: Schema.String,
	said: Schema.NullOr(Schema.String),
});
export type Model = typeof Model.Type;

/** A row's one action, besides opening it. */
export const Act = Schema.Literals(["remove", "signOut"]);
export type Act = typeof Act.Type;

export const Row = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	line: Schema.String,
	act: Schema.NullOr(Act),
});
export type Row = typeof Row.Type;

export const Section = Schema.Struct({title: Schema.String, rows: Schema.Array(Row)});

export const PlaceRow = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	line: Schema.String,
	opens: Schema.Boolean,
	granted: Schema.Boolean,
});
export type PlaceRow = typeof PlaceRow.Type;

export const Shown = Schema.TaggedUnion({
	empty: {},
	all: {
		sections: Schema.Array(Section),
		quiet: Schema.NullOr(Schema.String),
		cursor: Schema.String,
		said: Schema.NullOr(Schema.String),
	},
	program: {
		program: Schema.String,
		does: Schema.String,
		rows: Schema.Array(Row),
		/** Said in place of the rows of a program that asks to read nothing. */
		none: Schema.NullOr(Schema.String),
		canAdd: Schema.Boolean,
		back: Schema.Boolean,
		cursor: Schema.String,
		said: Schema.NullOr(Schema.String),
	},
	tools: {
		program: Schema.String,
		crumb: Schema.String,
		rows: Schema.Array(Row),
		cursor: Schema.String,
	},
	signIn: {
		program: Schema.String,
		crumb: Schema.String,
		tool: ToolName,
		name: Schema.String,
		reads: Schema.String,
		only: Schema.String,
	},
	places: {
		program: Schema.String,
		crumb: Schema.String,
		tool: ToolName,
		title: Schema.String,
		pick: Schema.String,
		as: Schema.String,
		repo: Schema.NullOr(Schema.String),
		rows: Schema.Array(PlaceRow),
		cursor: Schema.String,
	},
});
export type Shown = typeof Shown.Type;

/** A place, as the picker says who would see it: the source's own line (K5). */
const PICKED = {
	project: "Open to the company",
	me: "Private: only you would see it",
} as const satisfies Record<Sees, string>;

const day = (at: number) =>
	new Date(at).toLocaleDateString("en-US", {month: "short", day: "numeric", timeZone: "UTC"});

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const cap = (s: string) => `${s.slice(0, 1).toUpperCase()}${s.slice(1)}`;
const list = (names: readonly string[]) =>
	names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

const grantsOf = (conns: Connections, program: string) =>
	conns.flatMap((c) => c.grants.filter((g) => g.for === program));

/** A grant, as a program's own list says it: what it is, and who sees what is read. */
const grantRow = (g: Grant, last: boolean): Row => {
	const tool = TOOLS[g.tool];
	const read = g.last === null ? "Not read yet." : `Last read ${day(g.last)}.`;
	return {
		id: `grant:${g.id}`,
		name: reachName(g.reach),
		line: `${tool.name} ${tool.place}, ${SEES[g.sees].source}. ${SEES[g.sees].who}${last ? ` ${read}` : ""}`,
		act: "remove",
	};
};

/** The places shown now: the tool's, or one repository's folders. */
export const placesOf = (tool: ToolName, repo: string | null): readonly Place[] => {
	const top: readonly Place[] = PLACES[tool];
	return repo === null ? top : (top.find((p) => p.name === repo)?.inside ?? []);
};

const wantsOf = (program: string) => PROGRAMS.find((p) => p.name === program)?.wants ?? [];

/** The rows the cursor walks, in order: what j and k move over. */
const idsOf = (shown: Shown): readonly string[] => {
	switch (shown._tag) {
		case "empty":
		case "signIn":
			return [];
		case "all":
			return shown.sections.flatMap((s) => s.rows.map((r) => r.id));
		case "program":
		case "tools":
		case "places":
			return shown.rows.map((r) => r.id);
	}
};

/** The cursor asked for, if that row is there; else the first row. */
const cursorIn = (ids: readonly string[], cursor: string) =>
	ids.includes(cursor) ? cursor : (ids[0] ?? "");

const shownAt = (s: Model): Shown => {
	const w = s.where;
	switch (w._tag) {
		case "empty":
			return {_tag: "empty"};
		case "all": {
			const sections = PROGRAMS.flatMap((p) => {
				const rows = grantsOf(s.conns, p.name).map((g) => grantRow(g, true));
				return rows.length === 0 ? [] : [{title: p.name, rows}];
			});
			const logins = s.conns.flatMap((c): Row[] => {
				if (c.as === null) return [];
				const who = [...new Set(c.grants.map((g) => g.for))];
				return [
					{
						id: `login:${c.tool}`,
						name: TOOLS[c.tool].name,
						line:
							c.grants.length === 0
								? `Signed in as ${c.as}. Nothing reads with it.`
								: `Signed in as ${c.as}. ${plural(c.grants.length, "source")}, read by ${list(who)}.`,
						act: "signOut",
					},
				];
			});
			const nothing = PROGRAMS.filter((p) => grantsOf(s.conns, p.name).length === 0).map(
				(p) => p.name,
			);
			return {
				_tag: "all",
				sections: logins.length === 0 ? sections : [...sections, {title: "Sign-ins", rows: logins}],
				quiet:
					nothing.length === 0
						? null
						: `${list(nothing)} ${nothing.length === 1 ? "reads" : "read"} nothing.`,
				cursor: s.cursor,
				said: s.said,
			};
		}
		case "program": {
			const p = PROGRAMS.find((q) => q.name === w.program);
			const wants = p?.wants ?? [];
			const rows = grantsOf(s.conns, w.program).map((g) => grantRow(g, false));
			const add: Row = {
				id: "add",
				name: "Add a source",
				line: `${list(wants.map((t) => TOOLS[t].name))}, read only`,
				act: null,
			};
			return {
				_tag: "program",
				program: w.program,
				does: p?.does ?? "",
				rows: wants.length === 0 ? rows : [...rows, add],
				none: wants.length === 0 ? `${w.program} reads nothing, and asks to read nothing.` : null,
				canAdd: wants.length > 0,
				back: s.fromAll,
				cursor: s.cursor,
				said: s.said,
			};
		}
		case "tools":
			return {
				_tag: "tools",
				program: w.program,
				crumb: w.program,
				rows: wantsOf(w.program).map((t): Row => {
					const as = s.conns.find((c) => c.tool === t)?.as ?? null;
					return {
						id: `tool:${t}`,
						name: TOOLS[t].name,
						line: `${cap(TOOLS[t].reads)}. ${as === null ? "Not signed in" : `Signed in as ${as}`}`,
						act: null,
					};
				}),
				cursor: s.cursor,
			};
		case "add": {
			const words = TOOLS[w.tool];
			const crumb =
				w.repo !== null ? words.name : wantsOf(w.program).length > 1 ? "Add a source" : w.program;
			const as = s.conns.find((c) => c.tool === w.tool)?.as ?? null;
			if (as === null)
				return {
					_tag: "signIn",
					program: w.program,
					crumb,
					tool: w.tool,
					name: words.name,
					reads: words.reads,
					only: words.only,
				};
			const mine = grantsOf(s.conns, w.program);
			const has = (reach: Place["reach"]) =>
				reach !== null && mine.some((g) => g.tool === w.tool && sameReach(g.reach, reach));
			const rows = placesOf(w.tool, w.repo).map((p): PlaceRow => {
				const opens = p.reach === null;
				const granted = opens ? p.inside.some((q) => has(q.reach)) : has(p.reach);
				const state = granted
					? opens
						? `. ${w.program} reads some`
						: `. ${w.program} reads it`
					: "";
				return {
					id: p.name,
					name: p.name,
					line: `${p.detail}. ${PICKED[p.sees]}${state}`,
					opens,
					granted,
				};
			});
			return {
				_tag: "places",
				program: w.program,
				crumb,
				tool: w.tool,
				title: w.repo ?? words.name,
				pick:
					w.repo === null && w.tool === "github"
						? `Open a repository, then pick one folder ${w.program} may read.`
						: `Pick one ${words.place} ${w.program} may read.`,
				as,
				repo: w.repo,
				rows,
				cursor: s.cursor,
			};
		}
	}
};

/** What the window is shown, with the cursor on a row that is there. */
export const shownOf = (s: Model): Shown => {
	const shown = shownAt(s);
	return "cursor" in shown ? {...shown, cursor: cursorIn(idsOf(shown), shown.cursor)} : shown;
};

type Msg =
	| {readonly type: "seen"; readonly conns: Connections}
	| {
			readonly type: "go";
			readonly where: Where;
			readonly cursor: string;
			readonly fromAll?: boolean;
	  }
	| {readonly type: "move"; readonly delta: number}
	| {readonly type: "said"; readonly text: string | null};

type Step = readonly [Model, readonly []];
const machine = defineMachine({
	types: {model: {} as Model, msg: {} as Msg, ctx: undefined},
	cmds: [],
	init: (loaded): Step => [
		loaded ?? {conns: [], where: {_tag: "empty"}, fromAll: false, cursor: "", said: null},
		[],
	],
	update: {
		seen: (s, m): Step => [{...s, conns: m.conns}, []],
		go: (s, m): Step => [
			{...s, where: m.where, cursor: m.cursor, fromAll: m.fromAll ?? s.fromAll, said: null},
			[],
		],
		move: (s, m): Step => {
			const shown = shownOf(s);
			const ids = idsOf(shown);
			const at = Math.max(0, ids.indexOf("cursor" in shown ? shown.cursor : ""));
			const to = ids[Math.min(ids.length - 1, Math.max(0, at + m.delta))];
			return [{...s, cursor: to ?? s.cursor, said: null}, []];
		},
		said: (s, m): Step => [{...s, said: m.text}, []],
	},
});

const options = {ctx: undefined};

/** The person signing in and granting: made up. A real build reads it from the host's Author. */
const WHO = "owner";

/** A press on one row: Enter, Space or a click. */
export const Press = Schema.Struct({row: Schema.String, via: Via});
const Back = Schema.Struct({via: Via});

export const reads = defineProgram({
	name: "reads",
	description:
		"What one program may read: each source, who sees what it reads, and Add a source, which signs in and picks. Picking grants to that program only; removing a row ends it. Shown every program, it lists all sources and sign-ins. Follows what a pipe sends it. A design study, on a fake. It has a window.",
	inputs: {
		show: input(Show, "The program to show, or all of them: what installed and ask send."),
		move: input(Schema.Struct({delta: Schema.Int}), "Move the cursor by rows."),
		press: input(Press, "Open a row: add a source, pick a place, open a program. A person only.", {
			personOnly: true,
		}),
		add: input(Back, "Add a source to the program shown. A person only.", {personOnly: true}),
		signIn: input(
			Schema.Struct({tool: ToolName, via: Via}),
			"The stand-in sign-in: records the person, and nothing else. A person only.",
			{personOnly: true},
		),
		remove: input(Press, "End one grant, or sign out of a tool. A person only.", {
			personOnly: true,
		}),
		back: input(Back, "One step back."),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {},
	machines: {
		reads: kind({
			machine,
			state: Model,
			parent: "main",
			options: () => options,
			drawing: () => ({name: "reads", steps: {}}),
			status: (s) => s.where._tag,
		}),
	},
	view: {machine: "reads", data: Shown, of: shownOf},
	main: ({serve, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const runtime = yield* (yield* run(machine, options)).ready;
			yield* watch("reads", "reads", runtime);
			const tell = (msg: Msg) => runtime.dispatch(msg).pipe(Effect.orDie);
			yield* Stream.runForEach(manager.changes, (conns) => tell({type: "seen", conns})).pipe(
				Effect.forkScoped,
			);
			const go = (where: Where, cursor = "", fromAll?: boolean) =>
				tell({type: "go", where, cursor, ...(fromAll === undefined ? {} : {fromAll})});
			/** Add a source: straight to the tool when the program asks for one, else the tools. */
			const adding = (program: string) => {
				const wants = wantsOf(program);
				const [only] = wants;
				return wants.length === 1 && only !== undefined
					? go({_tag: "add", program, tool: only, repo: null})
					: go({_tag: "tools", program});
			};
			const grantAt = (
				program: string,
				tool: ToolName,
				place: Place,
				repo: string | null,
				via: Via,
			) =>
				Effect.gen(function* () {
					const reach = place.reach;
					if (reach === null) return;
					const where = repo === null ? place.name : `${repo}/${place.name}`;
					const find = (conns: Connections) =>
						conns
							.flatMap((c) => c.grants)
							.find((g) => g.for === program && sameReach(g.reach, reach));
					const had = find(yield* manager.now);
					if (had === undefined) {
						yield* manager.grant({tool, reach, for: program, by: WHO, via});
					}
					const conns = yield* manager.now;
					yield* tell({type: "seen", conns});
					const g = find(conns);
					yield* go({_tag: "program", program}, g === undefined ? "" : `grant:${g.id}`);
					yield* tell({
						type: "said",
						text:
							had !== undefined
								? `${program} reads ${where} already.`
								: `${program} may read ${where} now. ${SEES[g?.sees ?? "me"].who}`,
					});
				});
			const press = (row: string, via: Via) =>
				Effect.gen(function* () {
					const s = runtime.getState();
					const w = s.where;
					switch (w._tag) {
						case "all": {
							const g = s.conns.flatMap((c) => c.grants).find((x) => `grant:${x.id}` === row);
							if (g !== undefined) yield* go({_tag: "program", program: g.for}, row, true);
							return;
						}
						case "program":
							if (row === "add") yield* adding(w.program);
							return;
						case "tools": {
							const tool = wantsOf(w.program).find((t) => `tool:${t}` === row);
							if (tool !== undefined)
								yield* go({_tag: "add", program: w.program, tool, repo: null});
							return;
						}
						case "add": {
							const place = placesOf(w.tool, w.repo).find((p) => p.name === row);
							if (place === undefined) return;
							if (place.reach === null) return yield* go({...w, repo: place.name});
							return yield* grantAt(w.program, w.tool, place, w.repo, via);
						}
						case "empty":
							return;
					}
				});
			const remove = (row: string) =>
				Effect.gen(function* () {
					const conns = runtime.getState().conns;
					const g = conns.flatMap((c) => c.grants).find((x) => `grant:${x.id}` === row);
					if (g !== undefined) {
						yield* manager.revoke(g.id);
						return yield* tell({
							type: "said",
							text: `${g.for} no longer reads ${reachName(g.reach)}.`,
						});
					}
					const c = conns.find((x) => `login:${x.tool}` === row);
					if (c === undefined || c.as === null) return;
					const who = [...new Set(c.grants.map((x) => x.for))];
					yield* manager.disconnect(c.tool);
					yield* tell({
						type: "said",
						text:
							c.grants.length === 0
								? `Signed out of ${TOOLS[c.tool].name}.`
								: `Signed out of ${TOOLS[c.tool].name}. ${plural(c.grants.length, "source")} ended for ${list(who)}.`,
					});
				});
			const back = () => {
				const s = runtime.getState();
				const w = s.where;
				switch (w._tag) {
					case "add":
						if (w.repo !== null) return go({...w, repo: null}, w.repo);
						return wantsOf(w.program).length > 1
							? go({_tag: "tools", program: w.program}, `tool:${w.tool}`)
							: go({_tag: "program", program: w.program}, "add");
					case "tools":
						return go({_tag: "program", program: w.program}, "add");
					case "program":
						return s.fromAll ? go({_tag: "all"}, s.cursor, false) : Effect.void;
					case "all":
					case "empty":
						return Effect.void;
				}
			};
			yield* serve(
				{
					show: (v) =>
						v._tag === "all"
							? go({_tag: "all"}, "", false)
							: v.tool !== null && wantsOf(v.program).includes(v.tool)
								? go({_tag: "add", program: v.program, tool: v.tool, repo: null}, "", false)
								: go({_tag: "program", program: v.program}, "", false),
					move: (m) => tell({type: "move", delta: m.delta}),
					press: (p) => press(p.row, p.via),
					add: () => {
						const w = runtime.getState().where;
						return w._tag === "program" && wantsOf(w.program).length > 0
							? adding(w.program)
							: Effect.void;
					},
					signIn: (v) => manager.signIn(v.tool, WHO),
					remove: (p) => remove(p.row),
					back: () => back(),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
