import {defineMachine} from "@demlik/tea";
import {run} from "@demlik/tea/effect";
import {defineProgram, end, input, kind, output} from "@kampus/fabrika-old";
import {Effect, Schema, Stream} from "effect";
import {COPIED, Copied, lineFor} from "./lines.ts";
import {
	ConnectionManager,
	type Connections,
	Connections as ConnectionsSchema,
	Grant,
	reachName,
	SEES_WORDS,
	Sees,
	TOOLS,
	ToolName,
	Via,
} from "./manager.ts";
import {Said} from "./pick.ts";

// Seeing and undoing (K7), from the line: every grant, as rows.
//
//   tsh> grants                 every grant: what it reaches, which program reads it, who sees it
//                               d removes the selected one at once; y copies its line
//   tsh> grants | revoke        ↵ sends the selected grant down the pipe, and revoke ends it
//   tsh> revoke --grant g2      the same, typed: what `y` copied
//
// One job: list, and say. Removing at once is the one shortcut it keeps, since a person looking at
// a grant they no longer want should not have to type a second line for it.

export const Row = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	/** Which program reads it, and who sees what it reads: `Read by ask. Only you see it`. */
	line: Schema.String,
	sees: Sees,
});
export type Row = typeof Row.Type;

export const Group = Schema.Struct({
	tool: ToolName,
	name: Schema.String,
	as: Schema.String,
	rows: Schema.Array(Row),
});

export const Shown = Schema.Struct({
	groups: Schema.Array(Group),
	selected: Schema.String,
	said: Schema.NullOr(Said),
	/** The line that makes a first grant, when there is none. */
	start: Schema.String,
});
export type Shown = typeof Shown.Type;

export const Model = Schema.Struct({
	conns: ConnectionsSchema,
	selected: Schema.String,
	said: Schema.NullOr(Said),
});
export type Model = typeof Model.Type;

/** Each signed-in tool with grants, and its grants as rows, in the manager's order. */
export const groupsOf = (conns: Connections) =>
	conns.flatMap((c) =>
		c.as === null || c.grants.length === 0
			? []
			: [
					{
						tool: c.tool,
						name: TOOLS[c.tool].name,
						as: c.as,
						rows: c.grants.map((g) => ({
							id: g.id,
							name: reachName(g.reach),
							line: `Read by ${g.for}. ${SEES_WORDS[g.sees]}`,
							sees: g.sees,
						})),
					},
				],
	);

const ids = (conns: Connections) => conns.flatMap((c) => c.grants.map((g) => g.id));

/** The row to keep selected: the one asked for, else the row now at its place, else the first. */
const keep = (now: readonly string[], wanted: string, before: readonly string[]) => {
	if (now.includes(wanted)) return wanted;
	const at = before.indexOf(wanted);
	return now[Math.min(Math.max(at, 0), now.length - 1)] ?? "";
};

type Msg =
	| {readonly type: "seen"; readonly conns: Connections}
	| {readonly type: "move"; readonly delta: number}
	| {readonly type: "select"; readonly row: string}
	| {readonly type: "said"; readonly said: Said | null};

type Step = readonly [Model, readonly []];
const list = defineMachine({
	types: {model: {} as Model, msg: {} as Msg, ctx: undefined},
	cmds: [],
	init: (loaded): Step => [loaded ?? {conns: [], selected: "", said: null}, []],
	update: {
		seen: (s, m): Step => [
			{...s, conns: m.conns, selected: keep(ids(m.conns), s.selected, ids(s.conns))},
			[],
		],
		move: (s, m): Step => {
			const all = ids(s.conns);
			const at = all.indexOf(s.selected);
			const to = all[Math.min(all.length - 1, Math.max(0, at + m.delta))];
			return [{...s, selected: to ?? s.selected, said: null}, []];
		},
		select: (s, m): Step => [{...s, selected: m.row, said: null}, []],
		said: (s, m): Step => [{...s, said: m.said}, []],
	},
});

const options = {ctx: undefined};

export const shownOf = (s: Model): Shown => ({
	groups: groupsOf(s.conns),
	selected: s.selected,
	said: s.said,
	start: lineFor.connect("linear"),
});

const Press = Schema.Struct({row: Schema.String, via: Via});

export const grants = defineProgram({
	name: "grants",
	description:
		"Every grant: what it reaches, which program reads it, and who sees what it reads. `d` removes one at once; ↵ sends it down the pipe, so `grants | revoke` ends it. A design study, on a fake. It has a window.",
	inputs: {
		move: input(Schema.Struct({delta: Schema.Int}), "Move the selection by rows."),
		select: input(Schema.Struct({row: Schema.String}), "Select a row: a click."),
		send: input(Press, "Send the grant down the pipe: what revoke takes."),
		remove: input(Press, "Remove one grant at once. A person only.", {personOnly: true}),
		copied: input(Copied, "The window put the selected grant's line on the clipboard."),
		quit: input(Schema.Null, "The window quits."),
	},
	outputs: {
		grant: output(Grant, "The grant sent on: what revoke ends."),
	},
	machines: {
		list: kind({
			machine: list,
			state: Model,
			parent: "main",
			options: () => options,
			drawing: () => ({name: "list", steps: {}}),
			status: (s) => `${ids(s.conns).length} grants`,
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
			const named = (id: string) =>
				runtime
					.getState()
					.conns.flatMap((c) => c.grants)
					.find((g) => g.id === id);
			yield* serve(
				{
					move: (m) => tell({type: "move", delta: m.delta}),
					select: (r) => tell({type: "select", row: r.row}),
					send: (p) =>
						Effect.gen(function* () {
							const g = named(p.row);
							if (g === undefined) return;
							yield* send("grant", g);
							yield* tell({
								type: "said",
								said: {
									text: `Sent ${reachName(g.reach)} down the pipe`,
									line: lineFor.revoke(g.id),
								},
							});
						}),
					remove: (p) =>
						Effect.gen(function* () {
							const g = named(p.row);
							if (g === undefined) return;
							yield* manager.revoke(g.id);
							yield* tell({
								type: "said",
								said: {
									text: `Removed ${reachName(g.reach)}. ${g.for} no longer reads it`,
									line: lineFor.revoke(g.id),
								},
							});
						}),
					copied: (c) => tell({type: "said", said: {text: COPIED, line: c.line}}),
					quit: () => end,
				},
				{until: ["quit"]},
			);
		}).pipe(Effect.scoped),
});
