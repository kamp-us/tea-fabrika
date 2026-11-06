import {Clock, Context, Effect, Layer, Schema, type Stream, SubscriptionRef} from "effect";

// The one door every connectors program goes through: what the person has connected, what each
// grant may read, and who sees it. A fake only: no network, no login, no token. The "sign in" is
// a stand-in that records who signed in and nothing else (K4: a real login lives in the person's
// own store, read as Redacted on the line that sends it, and never reaches this shape).
//
//   const m = yield* ConnectionManager
//   yield* m.signIn("linear", "owner")
//   yield* m.grant({tool: "linear", reach: {_tag: "team", team: "Support"}, for: "ask", by: "owner", via: "line"})
//   (yield* m.now)[0].grants[0]
//   // {id: "g2", reach: {_tag: "team", team: "Support"}, sees: "me", via: "line", ...}   Support is private
//
// Picking is granting (K2): `grant` takes the thing picked, and there is no second yes or no.
// A read keeps the source's own visibility (K5): the manager sets `sees` from the place, never the caller.

/** The tools a person can connect. Only Linear and GitHub have a fake to pick from. */
export const ToolName = Schema.Literals(["linear", "github", "slack", "drive", "hubspot"]);
export type ToolName = typeof ToolName.Type;

/**
 * How a grant was made: a key, a click, or a typed line (`pick --team Platform`). Recorded on
 * every grant, read by nothing yet.
 */
export const Via = Schema.Literals(["key", "click", "line"]);
export type Via = typeof Via.Type;

/** What one grant may read: a Linear team, or one folder of a GitHub repository. */
export const Reach = Schema.TaggedUnion({
	team: {team: Schema.String},
	folder: {repo: Schema.String, path: Schema.String},
});
export type Reach = typeof Reach.Type;

/**
 * Who may see a place in the source itself: `public`, a Linear team or a repository everyone in
 * the company can read; `private`, a team or repository only some can.
 */
export const Visibility = Schema.Literals(["public", "private"]);
export type Visibility = typeof Visibility.Type;

/**
 * Who sees what a grant reads. A read keeps the source's own visibility (K5): a public place lands
 * in the `project`; a private one only with `me`, the person whose login it is, until they share
 * one item.
 */
export const Sees = Schema.Literals(["project", "me"]);
export type Sees = typeof Sees.Type;

/**
 * One grant. `for` is the program that may read; `sees` who sees what it reads, set from the
 * place's own visibility when it is granted. `by` and `at` are who granted it and when, on the
 * referee's clock; `via` is how it was made.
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
});
export type Grant = typeof Grant.Type;

/** One tool: signed in `as` someone since `at`, or not connected (`as: null`), with its grants. */
export const Connection = Schema.Struct({
	tool: ToolName,
	as: Schema.NullOr(Schema.String),
	at: Schema.NullOr(Schema.Finite),
	grants: Schema.Array(Grant),
});
export type Connection = typeof Connection.Type;

export const Connections = Schema.Array(Connection);
export type Connections = typeof Connections.Type;

/** A place a person can pick: one that grants (`reach`), or one that holds more (`inside`). */
export interface Place {
	readonly name: string;
	readonly detail: string;
	readonly visibility: Visibility;
	readonly reach: Reach | null;
	readonly inside: readonly Place[];
}

/** A tool's words, as its rows say them. */
export const TOOLS = {
	linear: {name: "Linear", reads: "issues", only: "Read only. Nothing is written to Linear."},
	github: {name: "GitHub", reads: "files", only: "Read only. Nothing is written to GitHub."},
	slack: {name: "Slack", reads: "messages", only: "Read only."},
	drive: {name: "Google Drive", reads: "documents", only: "Read only."},
	hubspot: {name: "HubSpot", reads: "records", only: "Read only."},
} as const satisfies Record<ToolName, {name: string; reads: string; only: string}>;

function folder(repo: string, path: string): Reach {
	return {_tag: "folder", repo, path};
}

function place(repo: string, path: string, detail: string, visibility: Visibility): Place {
	return {name: path, detail, visibility, reach: folder(repo, path), inside: []};
}

/**
 * The fake's places: two Linear teams, two GitHub repositories with their folders. Made up.
 * Platform is a public team and Support a private one; everyone at acme reads acme/docs, and
 * acme/web is private. A folder has its repository's visibility.
 */
export const PLACES = {
	linear: [
		{
			name: "Platform",
			detail: "42 issues",
			visibility: "public",
			reach: {_tag: "team", team: "Platform"},
			inside: [],
		},
		{
			name: "Support",
			detail: "17 issues",
			visibility: "private",
			reach: {_tag: "team", team: "Support"},
			inside: [],
		},
	],
	github: [
		{
			name: "acme/docs",
			detail: "3 folders",
			visibility: "public",
			reach: null,
			inside: [
				place("acme/docs", "docs/", "18 files", "public"),
				place("acme/docs", "guides/", "6 files", "public"),
				place("acme/docs", "adr/", "11 files", "public"),
			],
		},
		{
			name: "acme/web",
			detail: "2 folders",
			visibility: "private",
			reach: null,
			inside: [
				place("acme/web", "docs/", "4 files", "private"),
				place("acme/web", "src/", "212 files", "private"),
			],
		},
	],
	slack: [],
	drive: [],
	hubspot: [],
} as const satisfies Record<ToolName, readonly Place[]>;

/** A grant's reach in words: `Platform` or `acme/docs/docs/`. */
export const reachName = (reach: Reach) =>
	reach._tag === "team" ? reach.team : `${reach.repo}/${reach.path}`;

/** Do two reaches name the same place? */
export const sameReach = (a: Reach, b: Reach) => reachName(a) === reachName(b) && a._tag === b._tag;

/** The place that grants by its words, in one tool: `Platform`, `acme/web/docs/`; or undefined. */
export const placeNamed = (tool: ToolName, name: string): Place | undefined =>
	(PLACES[tool] as readonly Place[])
		.flatMap((p) => [p, ...p.inside])
		.find((p) => p.reach !== null && reachName(p.reach) === name);

/** Who sees what a grant of this reach reads: the source's own visibility, kept (K5). */
export const seesOf = (tool: ToolName, reach: Reach): Sees =>
	placeNamed(tool, reachName(reach))?.visibility === "public" ? "project" : "me";

/** Who sees it, in words, as every window says it. */
export const SEES_WORDS = {
	project: "The project sees what it reads",
	me: "Only you see it",
} as const satisfies Record<Sees, string>;

/** What a grant is told: the rest is the manager's to fill. */
export type Granting = Omit<Grant, "id" | "at" | "sees">;

export class ConnectionManager extends Context.Service<
	ConnectionManager,
	{
		readonly now: Effect.Effect<Connections>;
		/** The connections now, then again after each change. */
		readonly changes: Stream.Stream<Connections>;
		/** The stand-in sign-in: records who, and when. Nothing is asked of a provider. */
		readonly signIn: (tool: ToolName, as: string) => Effect.Effect<void>;
		/** Picking is granting. A place already granted for the same program is left as it is. */
		readonly grant: (granting: Granting) => Effect.Effect<void>;
		readonly revoke: (id: string) => Effect.Effect<void>;
		/** Ends every grant of the tool and the sign-in. A real one would revoke at the provider (K7). */
		readonly disconnect: (tool: ToolName) => Effect.Effect<void>;
	}
>()("@tea-fabrika/connections/ConnectionManager") {}

/** The made-up start: GitHub signed in, with acme/docs's docs/ granted to ask (the project sees it). */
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
			},
		],
	},
	{tool: "slack", as: null, at: null, grants: []},
	{tool: "drive", as: null, at: null, grants: []},
	{tool: "hubspot", as: null, at: null, grants: []},
];

/** The fake, on one SubscriptionRef: every program handed it sees the same connections. */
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
					yield* on(g.tool, (c) =>
						c.as === null || c.grants.some((h) => h.for === g.for && sameReach(h.reach, g.reach))
							? c
							: {...c, grants: [...c.grants, {...g, id, at, sees: seesOf(g.tool, g.reach)}]},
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
