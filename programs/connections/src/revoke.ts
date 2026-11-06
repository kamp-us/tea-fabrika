import {defineProgram, flag, input, output} from "@kampus/fabrika-old";
import {Effect, Schema} from "effect";
import {lineFor} from "./lines.ts";
import {ConnectionManager, Grant, reachName, TOOLS, ToolName} from "./manager.ts";

// End a grant, or every grant of a tool, from the line. No window: each prints what it ended.
//
//   tsh> revoke --grant g2              Revoked Support. ask no longer reads it.
//   tsh> grants | revoke                each grant grants sends on (↵ there) is ended
//   tsh> disconnect --from linear       Disconnected Linear. 2 grants ended.
//
// A real build revokes at the provider too, not only our copy (K7).

/** What was ended, as tsh prints it to a person. */
export const Revoked = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	for: Schema.String,
});
export type Revoked = typeof Revoked.Type;

/** A grant that is not there: tsh prints its words, `failed: no grant g9. To see each one: grants`. */
export class NoGrant extends Schema.TaggedError<NoGrant>()("NoGrant", {says: Schema.String}) {
	override get message(): string {
		return this.says;
	}
}

export const revoke = defineProgram({
	name: "revoke",
	description:
		"End one grant: `revoke --grant g2`, or each grant a pipe sends, as `grants | revoke`. It prints what it ended. A design study, on a fake.",
	flags: {
		grant: flag(Schema.UndefinedOr(Schema.String), "The grant to end, by its id: `--grant g2`."),
	},
	inputs: {
		grant: input(Grant, "A grant to end: what grants sends on ↵."),
	},
	outputs: {
		revoked: output(Revoked, "The grant ended.", {
			person: {line: (r) => `Revoked ${r.name}. ${r.for} no longer reads it.`},
		}),
	},
	main: ({flags, serve, send}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const named = (id: string) =>
				Effect.map(manager.now, (all) => all.flatMap((c) => c.grants).find((x) => x.id === id));
			const end1 = (g: Grant) =>
				Effect.gen(function* () {
					yield* manager.revoke(g.id);
					yield* send("revoked", {id: g.id, name: reachName(g.reach), for: g.for});
				});
			if (flags.grant !== undefined) {
				const g = yield* named(flags.grant);
				if (g === undefined)
					return yield* new NoGrant({says: `no grant ${flags.grant}. To see each one: grants`});
				return yield* end1(g);
			}
			// From a pipe, a grant already gone (removed with d meanwhile) is passed over.
			yield* serve({
				grant: (sent) =>
					Effect.gen(function* () {
						const g = yield* named(sent.id);
						if (g !== undefined) yield* end1(g);
					}),
			});
		}),
});

/** What a disconnect ended. */
export const Disconnected = Schema.Struct({tool: ToolName, ended: Schema.Int});

export const disconnect = defineProgram({
	name: "disconnect",
	description:
		"Sign out of one tool and end every grant it has: `disconnect --from linear`. It prints what it ended. A design study, on a fake.",
	flags: {
		from: flag(ToolName, "The tool to sign out of: linear or github."),
	},
	inputs: {},
	outputs: {
		disconnected: output(Disconnected, "The tool signed out of, and how many grants ended.", {
			person: {
				line: (d) =>
					`Disconnected ${TOOLS[d.tool].name}. ${d.ended} grant${d.ended === 1 ? "" : "s"} ended. To connect again: ${lineFor.connect(d.tool)}`,
			},
		}),
	},
	main: ({flags, send}) =>
		Effect.gen(function* () {
			const manager = yield* ConnectionManager;
			const ended = (yield* manager.now).find((c) => c.tool === flags.from)?.grants.length ?? 0;
			yield* manager.disconnect(flags.from);
			yield* send("disconnected", {tool: flags.from, ended});
		}),
});
