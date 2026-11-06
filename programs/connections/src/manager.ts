import {Clock, Context, Effect, Layer, Schema, type Stream, SubscriptionRef} from "effect";

// The one door every program of this study goes through: which tools the person is signed in to,
// and what each installed program may read. A fake only: no network, no login, no token. The
// "sign in" is a stand-in that records who signed in and nothing else (K4: a real login lives in
// the person's own store, read as Redacted on the line that sends it, and never reaches this shape).
//
//   const m = yield* ConnectionManager
//   yield* m.signIn("linear", "owner")
//   yield* m.grant({tool: "linear", reach: {_tag: "team", team: "Support"}, for: "ask", by: "owner", via: "key"})
//   (yield* m.now)[0].grants[0]
//   // {id: "g3", for: "ask", reach: {_tag: "team", team: "Support"}, sees: "me", last: null, ...}
//
// Design 4: a grant is always for one program (`for`), as an Android permission is for one app.
// Picking is granting (K2). A read keeps the source's own visibility (K5): `sees` comes from the
// place picked, never from the person picking.

/** The tools a person can connect. Only Linear and GitHub have a fake to pick from. */
export const ToolName = Schema.Literals(["linear", "github"]);
export type ToolName = typeof ToolName.Type;

/** How a press reached the program: a key or a click. Recorded on every grant, read by nothing yet. */
export const Via = Schema.Literals(["key", "click"]);
export type Via = typeof Via.Type;

/**
 * Who sees what a grant reads, kept from the source (K5): `project`, the place is open to the
 * whole company there (a public Linear team, a repository everyone in acme reads); `me`, it is
 * private there, so what is read lands only in the person's own space.
 */
export const Sees = Schema.Literals(["project", "me"]);
export type Sees = typeof Sees.Type;

/** What one grant may read: a Linear team, or one folder of a GitHub repository. */
export const Reach = Schema.TaggedUnion({
	team: {team: Schema.String},
	folder: {repo: Schema.String, path: Schema.String},
});
export type Reach = typeof Reach.Type;

/**
 * One grant: `for` is the one program that may read it. `by` and `at` are who granted it and when,
 * on the referee's clock; `via` is how the press came; `last` is when the program last read it
 * (`null`: not yet).
 */
export const Grant = Schema.Struct({
	id: Schema.String,
	tool: ToolName,
	reach: Reach,
	for: Schema.String,
	sees: Sees,
	by: Schema.String,
	at: Schema.Finite,
	via: Via,
	last: Schema.NullOr(Schema.Finite),
});
export type Grant = typeof Grant.Type;

/** One tool: signed in `as` someone since `at`, or not (`as: null`), with every program's grants. */
export const Connection = Schema.Struct({
	tool: ToolName,
	as: Schema.NullOr(Schema.String),
	at: Schema.NullOr(Schema.Finite),
	grants: Schema.Array(Grant),
});
export type Connection = typeof Connection.Type;

export const Connections = Schema.Array(Connection);
export type Connections = typeof Connections.Type;

/** A place a person can pick: one that grants (`reach`, with who sees it), or one that holds more. */
export interface Place {
	readonly name: string;
	readonly detail: string;
	readonly reach: Reach | null;
	/** Who sees what is read from it, as the source has it. On a repository, what its folders keep. */
	readonly sees: Sees;
	readonly inside: readonly Place[];
}

/** A tool's words, as its rows say them. */
export const TOOLS = {
	linear: {
		name: "Linear",
		place: "team",
		reads: "issues from one team",
		only: "Read only. Nothing is written to Linear.",
	},
	github: {
		name: "GitHub",
		place: "folder",
		reads: "files from one folder",
		only: "Read only. Nothing is written to GitHub.",
	},
} as const satisfies Record<ToolName, {name: string; place: string; reads: string; only: string}>;

/** Who sees it, in words: what every row and status line says of a grant (K5). */
export const SEES = {
	project: {source: "open to the company", who: "The project sees what it reads."},
	me: {source: "private", who: "Only you see it. Share one item to show the project."},
} as const satisfies Record<Sees, {source: string; who: string}>;

/**
 * The fake's places: two Linear teams, two GitHub repositories with their folders. Made up.
 * Platform is a public team and Support a private one; everyone in acme reads acme/docs, and
 * acme/web is private.
 */
export const PLACES = {
	linear: [
		{name: "Platform", detail: "42 issues", reach: team("Platform"), sees: "project", inside: []},
		{name: "Support", detail: "17 issues", reach: team("Support"), sees: "me", inside: []},
	],
	github: [
		{
			name: "acme/docs",
			detail: "3 folders",
			reach: null,
			sees: "project",
			inside: [
				{
					name: "docs/",
					detail: "18 files",
					reach: folder("acme/docs", "docs/"),
					sees: "project",
					inside: [],
				},
				{
					name: "guides/",
					detail: "6 files",
					reach: folder("acme/docs", "guides/"),
					sees: "project",
					inside: [],
				},
				{
					name: "adr/",
					detail: "11 files",
					reach: folder("acme/docs", "adr/"),
					sees: "project",
					inside: [],
				},
			],
		},
		{
			name: "acme/web",
			detail: "2 folders",
			reach: null,
			sees: "me",
			inside: [
				{
					name: "docs/",
					detail: "4 files",
					reach: folder("acme/web", "docs/"),
					sees: "me",
					inside: [],
				},
				{
					name: "src/",
					detail: "212 files",
					reach: folder("acme/web", "src/"),
					sees: "me",
					inside: [],
				},
			],
		},
	],
} as const satisfies Record<ToolName, readonly Place[]>;

function team(name: string): Reach {
	return {_tag: "team", team: name};
}

function folder(repo: string, path: string): Reach {
	return {_tag: "folder", repo, path};
}

/** A grant's reach in words: `Platform` or `acme/docs/docs/`. */
export const reachName = (reach: Reach) =>
	reach._tag === "team" ? reach.team : `${reach.repo}/${reach.path}`;

/** Do two reaches name the same place? */
export const sameReach = (a: Reach, b: Reach) => a._tag === b._tag && reachName(a) === reachName(b);

/** Who sees what is read from a place: the source's own line, looked up in the fake's places. */
export const seesOf = (tool: ToolName, reach: Reach): Sees => {
	const all = (PLACES[tool] as readonly Place[]).flatMap((p) => [p, ...p.inside]);
	return all.find((p) => p.reach !== null && sameReach(p.reach, reach))?.sees ?? "me";
};

/**
 * An installed program: its name, what it does, and the tools it asks to read (an Android app's
 * manifest). The host's own list in a real build; made up here, past ask and tracker.
 */
export interface Program {
	readonly name: string;
	readonly does: string;
	readonly wants: readonly ToolName[];
}

export const PROGRAMS: readonly Program[] = [
	{name: "ask", does: "Answers a question from issues and docs.", wants: ["linear", "github"]},
	{name: "tracker", does: "Lists the tickets on this project.", wants: ["github"]},
	{name: "notes", does: "Keeps your notes on this computer.", wants: []},
	{name: "clock", does: "Shows the time where each teammate is.", wants: []},
];

/** What a grant is told: the rest is the manager's to fill. */
export type Granting = Omit<Grant, "id" | "at" | "sees" | "last">;

export class ConnectionManager extends Context.Service<
	ConnectionManager,
	{
		readonly now: Effect.Effect<Connections>;
		/** The connections now, then again after each change. */
		readonly changes: Stream.Stream<Connections>;
		/** The stand-in sign-in: records who, and when. Nothing is asked of a provider. */
		readonly signIn: (tool: ToolName, as: string) => Effect.Effect<void>;
		/** Picking is granting. A place already granted to the same program is left as it is. */
		readonly grant: (granting: Granting) => Effect.Effect<void>;
		readonly revoke: (id: string) => Effect.Effect<void>;
		/** Ends the sign-in and every grant made with it. A real one would revoke at the provider (K7). */
		readonly disconnect: (tool: ToolName) => Effect.Effect<void>;
	}
>()("@tea-fabrika/connections/ConnectionManager") {}

/** Nov 6 2026, 07:00 UTC: the made-up "last read" of the seed's grants. */
const LAST = 1793948400000;

/**
 * The made-up start: GitHub signed in, ask reads acme/docs's docs/ (the project sees it) and
 * tracker reads acme/web's src/ (only you see it). Linear is not signed in.
 */
export const SEED: Connections = [
	{tool: "linear", as: null, at: null, grants: []},
	{
		tool: "github",
		as: "owner",
		at: 1793900000000,
		grants: [
			{
				id: "g1",
				tool: "github",
				reach: folder("acme/docs", "docs/"),
				for: "ask",
				sees: "project",
				by: "owner",
				at: 1793900000000,
				via: "click",
				last: LAST,
			},
			{
				id: "g2",
				tool: "github",
				reach: folder("acme/web", "src/"),
				for: "tracker",
				sees: "me",
				by: "owner",
				at: 1793900000000,
				via: "key",
				last: LAST,
			},
		],
	},
];

/** The fake, on one SubscriptionRef: every program handed it sees the same grants. */
export const makeFake = (seed: Connections = SEED) =>
	Effect.gen(function* () {
		const ref = yield* SubscriptionRef.make(seed);
		let n = seed.flatMap((c) => c.grants).length;
		const on = (tool: ToolName, f: (c: Connection) => Connection) =>
			SubscriptionRef.update(ref, (all) => all.map((c) => (c.tool === tool ? f(c) : c)));
		return ConnectionManager.of({
			now: SubscriptionRef.get(ref),
			changes: SubscriptionRef.changes(ref),
			signIn: (tool, as) =>
				Effect.gen(function* () {
					const at = yield* Clock.currentTimeMillis;
					yield* on(tool, (c) => ({...c, as, at}));
				}),
			grant: (g) =>
				Effect.gen(function* () {
					const at = yield* Clock.currentTimeMillis;
					n += 1;
					const id = `g${n}`;
					const sees = seesOf(g.tool, g.reach);
					yield* on(g.tool, (c) =>
						c.as === null || c.grants.some((h) => h.for === g.for && sameReach(h.reach, g.reach))
							? c
							: {...c, grants: [...c.grants, {...g, id, at, sees, last: null}]},
					);
				}),
			revoke: (id) =>
				SubscriptionRef.update(ref, (all) =>
					all.map((c) => ({...c, grants: c.grants.filter((g) => g.id !== id)})),
				),
			disconnect: (tool) => on(tool, (c) => ({...c, as: null, at: null, grants: []})),
		});
	});

/** The fake as a layer, for a test: each build is a fresh one. */
export const fakeLayer = (seed?: Connections) => Layer.effect(ConnectionManager, makeFake(seed));
