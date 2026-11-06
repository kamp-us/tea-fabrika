import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind, output} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	PROGRAMS,
	reachName,
	Via,
} from "./manager.ts";
import {Show} from "./reads.ts";

// Design 4 of the connectors study, the first half of `installed | reads`: the installed
// programs, one row each, as Android's app list is. Choosing one sends it down the pipe, so reads
// shows what that program may read. The first row, "All programs", sends every program at once:
// the one place to see and undo everything (K7).
//
//   tsh> installed | reads
//   j k   move        ↵ choose: {_tag: "program", program: "ask", tool: null} goes to reads
//
// (`programs` would be the plain name, but it is tsh's own builtin, and a builtin never sits in
// a pipe: packages/fabrika/src/shell/grammar.ts:86.)

export const Row = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	line: Schema.String,
});
export type Row = typeof Row.Type;

export const Model = Schema.Struct({conns: ConnectionsSchema, selected: Schema.String});
export type Model = typeof Model.Type;

/** What the window is shown: the "All programs" row, then one row per installed program. */
export const Shown = Schema.Struct({
	all: Row,
	rows: Schema.Array(Row),
	selected: Schema.String,
});
export type Shown = typeof Shown.Type;

const ALL = "all";

/** A program's row: what it reads now, in its own words. */
export const shownOf = (s: Model): Shown => {
	const grants = s.conns.flatMap((c) => c.grants);
	const rows = PROGRAMS.map((p): Row => {
		const mine = grants.filter((g) => g.for === p.name).map((g) => reachName(g.reach));
		const line =
			p.wants.length === 0
				? "Reads nothing"
				: mine.length === 0
					? "May read nothing yet"
					: `Reads ${mine.join(", ")}`;
		return {id: p.name, name: p.name, line};
	});
	const n = grants.length;
	const signed = s.conns.filter((c) => c.as !== null).length;
	return {
		all: {
			id: ALL,
			name: "All programs",
			line: `${n} source${n === 1 ? "" : "s"}, ${signed} sign-in${signed === 1 ? "" : "s"}`,
		},
		rows,
		selected: s.selected,
	};
};

const idsOf = (shown: Shown) => [shown.all.id, ...shown.rows.map((r) => r.id)];

type Msg =
	| {readonly type: "seen"; readonly conns: Connections}
	| {readonly type: "move"; readonly delta: number}
	| {readonly type: "select"; readonly row: string};

type Step = readonly [Model, readonly []];
const list = defineMachine({
	types: {model: {} as Model, msg: {} as Msg, ctx: undefined},
	cmds: [],
	init: (loaded): Step => [loaded ?? {conns: [], selected: "ask"}, []],
	update: {
		seen: (s, m): Step => [{...s, conns: m.conns}, []],
		move: (s, m): Step => {
			const ids = idsOf(shownOf(s));
			const at = ids.indexOf(s.selected);
			return [
				{...s, selected: ids[Math.min(ids.length - 1, Math.max(0, at + m.delta))] ?? s.selected},
				[],
			];
		},
		select: (s, m): Step => [{...s, selected: m.row}, []],
	},
});

const options = {ctx: undefined};

/** A press on one row: Enter or a click. */
export const Press = Schema.Struct({row: Schema.String, via: Via});

export const installed = defineProgram({
	name: "installed",
	description:
		"The installed programs, each with what it reads now. Choosing one sends it on, so `installed | reads` shows what it may read; All programs sends every one. A design study, on a fake. It has a window.",
	inputs: {
		move: input(Schema.Struct({delta: Schema.Int}), "Move the selection by rows."),
		choose: input(Press, "Choose a row: it goes down the pipe, so reads shows it."),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {
		show: output(Show, "The program chosen, or all of them: what reads shows."),
	},
	machines: {
		list: kind({
			machine: list,
			state: Model,
			parent: "main",
			options: () => options,
			drawing: () => ({name: "list", steps: {}}),
			status: (s) => s.selected,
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
			const choose = (row: string) =>
				Effect.gen(function* () {
					if (row !== ALL && !PROGRAMS.some((p) => p.name === row)) return;
					yield* tell({type: "select", row});
					yield* send(
						"show",
						row === ALL ? {_tag: "all"} : {_tag: "program", program: row, tool: null},
					);
				});
			yield* serve(
				{
					move: (m) => tell({type: "move", delta: m.delta}),
					choose: (p) => choose(p.row),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
