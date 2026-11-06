import {Clock, Context, Effect, Layer, Schema, type Stream, SubscriptionRef} from "effect";

// The one door every connections program goes through: what the person has connected, what each
// grant may read, and who sees it. A fake only: no network, no login, no token. The "sign in" is
// a stand-in that records who signed in and nothing else (K4: a real login lives in the person's
// own store, read as Redacted on the line that sends it, and never reaches this shape).
//
//   const m = yield* ConnectionManager
//   yield* m.signIn("linear", "owner")
//   yield* m.grant({tool: "linear", reach: {_tag: "team", team: "Platform"}, for: "ask", by: "owner", via: "key"})
//   (yield* m.now)[0]
//   // {tool: "linear", as: "owner", at: 1793955600000, declined: null, grants: [{id: "g2", reach: {_tag: "team", ...}, sees: "project", ...}]}
//   yield* m.decline("hubspot", "owner", "click")   // "Not for me": ask offers HubSpot no more (K8)
//
// Picking is granting (K2): `grant` takes the thing picked, and there is no second yes or no.

/** The tools a person can connect. Linear, GitHub and HubSpot have a fake to pick from. */
export const ToolName = Schema.Literals(["linear", "github", "slack", "drive", "hubspot"]);
export type ToolName = typeof ToolName.Type;

/** How a press reached the program: a key or a click. Recorded on every grant, read by nothing yet. */
export const Via = Schema.Literals(["key", "click"]);
export type Via = typeof Via.Type;

/** What one grant may read: a Linear team, one folder of a GitHub repository, or a HubSpot object. */
export const Reach = Schema.TaggedUnion({
	team: {team: Schema.String},
	folder: {repo: Schema.String, path: Schema.String},
	/** HubSpot's word: an object is one kind of CRM record, as Tickets or Contacts. */
	object: {object: Schema.String},
});
export type Reach = typeof Reach.Type;

/**
 * Who sees what a grant reads: the source's own line (K5). `project`: the place is open to the
 * whole company in the source (a public Linear team, a repository everyone can read), so what is
 * read may land in the project. `me`: private there, so it lands only in the person's own space.
 */
export const Sees = Schema.Literals(["project", "me"]);
export type Sees = typeof Sees.Type;

/**
 * One grant. `for` is the program that may read; `sees` who sees what it reads, copied from the
 * place by the manager, never told by the program (K5). `by` and `at` are who granted it and when,
 * on the referee's clock; `via` is how the press came.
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

/**
 * "Not for me" (K8): the person said no to a program's offer to connect this tool. Who, when on the
 * referee's clock, and how the press came. Kept when the tool is connected or disconnected later:
 * it is a fact about what was said, and an offer reads it only while the tool is not connected.
 */
const Declined = Schema.Struct({by: Schema.String, at: Schema.Finite, via: Via});

/** One tool: signed in `as` someone since `at`, or not connected (`as: null`), with its grants. */
export const Connection = Schema.Struct({
	tool: ToolName,
	as: Schema.NullOr(Schema.String),
	at: Schema.NullOr(Schema.Finite),
	grants: Schema.Array(Grant),
	/** Not null: no program offers to connect this tool again (K8). The fake has one person. */
	declined: Schema.NullOr(Declined),
});
export type Connection = typeof Connection.Type;

export const Connections = Schema.Array(Connection);
export type Connections = typeof Connections.Type;

/**
 * A place a person can pick: one that grants (`reach`), or one that holds more (`inside`). `sees`
 * is the source's own visibility: a repository's folders keep their repository's.
 */
export interface Place {
	readonly name: string;
	readonly detail: string;
	readonly sees: Sees;
	readonly reach: Reach | null;
	readonly inside: readonly Place[];
}

/** A tool's words, as its rows say them. */
export const TOOLS = {
	linear: {name: "Linear", reads: "issues", only: "Read only. Nothing is written to Linear."},
	github: {name: "GitHub", reads: "files", only: "Read only. Nothing is written to GitHub."},
	slack: {name: "Slack", reads: "messages", only: "Read only."},
	drive: {name: "Google Drive", reads: "documents", only: "Read only."},
	hubspot: {name: "HubSpot", reads: "records", only: "Read only. Nothing is written to HubSpot."},
} as const satisfies Record<ToolName, {name: string; reads: string; only: string}>;

/**
 * The fake's places: two Linear teams, two GitHub repositories with their folders, two HubSpot
 * objects. Made up. Platform is a public team, acme/docs is readable by everyone at acme and
 * HubSpot's Tickets are shared with every user; Support is a private team, acme/web a private
 * repository and Contacts are owned by the person, so both of K5's cases show for each tool.
 */
export const PLACES = {
	linear: [
		{
			name: "Platform",
			detail: "42 issues",
			sees: "project",
			reach: {_tag: "team", team: "Platform"},
			inside: [],
		},
		{
			name: "Support",
			detail: "17 issues",
			sees: "me",
			reach: {_tag: "team", team: "Support"},
			inside: [],
		},
	],
	github: [
		{
			name: "acme/docs",
			detail: "3 folders",
			sees: "project",
			reach: null,
			inside: [
				{
					name: "docs/",
					detail: "18 files",
					sees: "project",
					reach: folder("acme/docs", "docs/"),
					inside: [],
				},
				{
					name: "guides/",
					detail: "6 files",
					sees: "project",
					reach: folder("acme/docs", "guides/"),
					inside: [],
				},
				{
					name: "adr/",
					detail: "11 files",
					sees: "project",
					reach: folder("acme/docs", "adr/"),
					inside: [],
				},
			],
		},
		{
			name: "acme/web",
			detail: "2 folders",
			sees: "me",
			reach: null,
			inside: [
				{
					name: "docs/",
					detail: "4 files",
					sees: "me",
					reach: folder("acme/web", "docs/"),
					inside: [],
				},
				{
					name: "src/",
					detail: "212 files",
					sees: "me",
					reach: folder("acme/web", "src/"),
					inside: [],
				},
			],
		},
	],
	slack: [],
	drive: [],
	hubspot: [
		{
			name: "Tickets",
			detail: "86 tickets",
			sees: "project",
			reach: {_tag: "object", object: "Tickets"},
			inside: [],
		},
		{
			name: "Contacts",
			detail: "1,204 contacts",
			sees: "me",
			reach: {_tag: "object", object: "Contacts"},
			inside: [],
		},
	],
} as const satisfies Record<ToolName, readonly Place[]>;

function folder(repo: string, path: string): Reach {
	return {_tag: "folder", repo, path};
}

/** A grant's reach in words: `Platform`, `acme/docs/docs/` or `Tickets`. */
export const reachName = Reach.match({
	team: (r) => r.team,
	folder: (r) => `${r.repo}/${r.path}`,
	object: (r) => r.object,
});

/** Do two reaches name the same place? */
export const sameReach = (a: Reach, b: Reach) => reachName(a) === reachName(b) && a._tag === b._tag;

/** Who sees what a reach reads, from its place. A place the fake does not know is private. */
export const seesOf = (tool: ToolName, reach: Reach): Sees => {
	const all = (PLACES[tool] as readonly Place[]).flatMap((p) => [p, ...p.inside]);
	return all.find((p) => p.reach !== null && sameReach(p.reach, reach))?.sees ?? "me";
};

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
		/** "Not for me" (K8): no program offers to connect this tool again. Said once, kept. */
		readonly decline: (tool: ToolName, by: string, via: Via) => Effect.Effect<void>;
		/** Ends every grant of the tool and the sign-in. A real one would revoke at the provider (K7). */
		readonly disconnect: (tool: ToolName) => Effect.Effect<void>;
	}
>()("@tea-fabrika/connections/ConnectionManager") {}

/** The made-up start: GitHub signed in, with acme/docs's docs/ granted to ask; nothing else. */
export const SEED: Connections = [
	{tool: "linear", as: null, at: null, grants: [], declined: null},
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
		declined: null,
	},
	{tool: "slack", as: null, at: null, grants: [], declined: null},
	{tool: "drive", as: null, at: null, grants: [], declined: null},
	{tool: "hubspot", as: null, at: null, grants: [], declined: null},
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
			decline: (tool, by, via) =>
				Effect.gen(function* () {
					const at = yield* Clock.currentTimeMillis;
					yield* on(tool, (c) => (c.declined === null ? {...c, declined: {by, at, via}} : c));
				}),
			disconnect: (tool) => on(tool, (c) => ({...c, as: null, at: null, grants: []})),
		});
	});

/** The fake as a layer, for a test: each build is a fresh one. */
export const fakeLayer = (seed?: Connections) => Layer.effect(ConnectionManager, makeFake(seed));
