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

// Design 1 of the connectors study: every connection in one place, as its own program.
//
//   tsh> connections | pick          the list here; the tool chosen opens in pick, beside it
//   tsh> ask | connections | pick    ask's Connect chooses the tool here, and pick follows
//
//   j k        move          ↵ choose: send the tool down the pipe, so pick opens it
//   d          disconnect a tool, or remove one grant: at once, said on the status line
//
// A row is a tool, or one of its grants under it. What a row says comes from the one fake
// ConnectionManager every program here is handed, so a grant made in pick shows here at once.

/** A row: a tool, or one grant of a connected tool, indented under it. */
export const Row = Schema.TaggedUnion({
	tool: {
		id: Schema.String,
		tool: ToolName,
		name: Schema.String,
		line: Schema.String,
		connected: Schema.Boolean,
		/** A tool with no fake to pick from yet: listed under "More tools". */
		more: Schema.Boolean,
	},
	grant: {id: Schema.String, tool: ToolName, name: Schema.String, line: Schema.String},
});
export type Row = typeof Row.Type;

export const Model = Schema.Struct({
	conns: ConnectionsSchema,
	selected: Schema.String,
	said: Schema.NullOr(Schema.String),
});
export type Model = typeof Model.Type;

/** What the window is shown. */
export const Shown = Schema.Struct({
	rows: Schema.Array(Row),
	selected: Schema.String,
	said: Schema.NullOr(Schema.String),
});
export type Shown = typeof Shown.Type;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The rows, in order: Linear and GitHub, each with its grants, then the tools still to come. */
export const rowsOf = (conns: Connections): readonly Row[] =>
	conns.flatMap((c): Row[] => {
		const words = TOOLS[c.tool];
		const more = c.tool !== "linear" && c.tool !== "github";
		const tool: Row = {
			_tag: "tool",
			id: `tool:${c.tool}`,
			tool: c.tool,
			name: words.name,
			connected: c.as !== null,
			more,
			line:
				c.as === null
					? "Not connected"
					: c.grants.length === 0
						? `Signed in as ${c.as}. Nothing picked yet`
						: `Signed in as ${c.as}. ${plural(c.grants.length, "grant")}`,
		};
		const grants = c.grants.map((g): Row => ({
			_tag: "grant",
			id: `grant:${g.id}`,
			tool: c.tool,
			name: reachName(g.reach),
			line: `Read by ${g.for}. Seen only by you`,
		}));
		return [tool, ...grants];
	});

/** The row to keep selected: the one asked for, else the row now at its place, else the first. */
const keep = (rows: readonly Row[], wanted: string, before: readonly Row[]) => {
	if (rows.some((r) => r.id === wanted)) return wanted;
	const at = before.findIndex((r) => r.id === wanted);
	return rows[Math.min(Math.max(at, 0), rows.length - 1)]?.id ?? "";
};

type Msg =
	| {readonly type: "seen"; readonly conns: Connections}
	| {readonly type: "move"; readonly delta: number}
	| {readonly type: "select"; readonly row: string}
	| {readonly type: "said"; readonly text: string | null};

const list = defineMachine({
	types: {model: {} as Model, msg: {} as Msg, ctx: undefined},
	cmds: [],
	init: (loaded): readonly [Model, readonly []] => [
		loaded ?? {conns: [], selected: "tool:linear", said: null},
		[],
	],
	update: {
		seen: (s, m): readonly [Model, readonly []] => [
			{...s, conns: m.conns, selected: keep(rowsOf(m.conns), s.selected, rowsOf(s.conns))},
			[],
		],
		move: (s, m): readonly [Model, readonly []] => {
			const rows = rowsOf(s.conns);
			const at = rows.findIndex((r) => r.id === s.selected);
			const to = rows[Math.min(rows.length - 1, Math.max(0, at + m.delta))];
			return [{...s, selected: to?.id ?? s.selected, said: null}, []];
		},
		select: (s, m): readonly [Model, readonly []] => [{...s, selected: m.row, said: null}, []],
		said: (s, m): readonly [Model, readonly []] => [{...s, said: m.text}, []],
	},
});

const options = {ctx: undefined};

export const shownOf = (s: Model): Shown => ({
	rows: rowsOf(s.conns),
	selected: s.selected,
	said: s.said,
});

/** A tool asked for: by a pipe (ask's Connect), or by the window. */
export const Want = Schema.Struct({tool: ToolName});
export type Want = typeof Want.Type;

/** A press on one row: Enter or a click. */
export const Press = Schema.Struct({row: Schema.String, via: Via});

export const connections = defineProgram({
	name: "connections",
	description:
		"Every connection in one place: each tool, whether it is signed in, and each grant: what it may read, which program reads it, and who sees it. Choosing a tool sends it on, so `connections | pick` opens it beside. A design study, on a fake. It has a window.",
	inputs: {
		want: input(Want, "A tool asked for, as ask's Connect sends it: selected here, and sent on."),
		move: input(Schema.Struct({delta: Schema.Int}), "Move the selection by rows."),
		choose: input(Press, "Choose a row: its tool goes down the pipe, so pick opens it."),
		remove: input(Press, "Disconnect a tool, or remove one grant. A person only.", {
			personOnly: true,
		}),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {
		want: output(Want, "The tool chosen: what pick opens, beside this."),
	},
	machines: {
		list: kind({
			machine: list,
			state: Model,
			parent: "main",
			options: () => options,
			drawing: () => ({name: "list", steps: {}}),
			status: (s) => `${s.conns.filter((c) => c.as !== null).length} connected`,
		}),
	},
	view: {machine: "list", data: Shown, of: shownOf},
	main: ({serve, send, watch}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const runtime = yield* (yield* run(list, options)).ready;
			yield* watch("list", "list", runtime);
			const tell = (msg: Msg) => runtime.dispatch(msg).pipe(Effect.orDie);
			yield* Stream.runForEach(manager.changes, (conns) => tell({type: "seen", conns})).pipe(
				Effect.forkScoped,
			);
			const rowNamed = (id: string) => rowsOf(runtime.getState().conns).find((r) => r.id === id);
			const choose = (id: string) =>
				Effect.gen(function* () {
					const row = rowNamed(id);
					if (row === undefined) return;
					yield* tell({type: "select", row: id});
					yield* send("want", {tool: row.tool});
				});
			const remove = (id: string) =>
				Effect.gen(function* () {
					const row = rowNamed(id);
					if (row === undefined) return;
					if (row._tag === "grant") {
						yield* manager.revoke(id.slice("grant:".length));
						yield* tell({type: "said", text: `Removed ${row.name}. Nothing reads it now`});
					} else if (row.connected) {
						const n = runtime.getState().conns.find((c) => c.tool === row.tool)?.grants.length;
						yield* manager.disconnect(row.tool);
						yield* tell({
							type: "said",
							text: `Disconnected ${row.name}. ${plural(n ?? 0, "grant")} ended`,
						});
					}
				});
			yield* serve(
				{
					want: (w) => choose(`tool:${w.tool}`),
					move: (m) => tell({type: "move", delta: m.delta}),
					choose: (p) => choose(p.row),
					remove: (p) => remove(p.row),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
