/** A listed person's yes to one commit, from the line they typed in a room. It is the only way from a program to a review. */
import { Errors, type HostAccount } from "@kalfa/codehost";
import * as approve from "@kalfa/fabrika/approve";
import type { HumanId } from "@kalfa/identity";
import { Pack, PackRefused, SendFailed } from "@kalfa/os";
import type { PayingHost } from "@kalfa/os/node";
import { Program } from "@kalfa/program";
import { Context, Effect, Schema } from "effect";

import type { ReviewHost } from "./LocalHosts.ts";
import type { buildPacks } from "./Packs.ts";

type Input = typeof approve.approve.input.Type;
interface Options {
  /** The account of each member who may review, by the project's own file. Nobody ever types an account. */
  readonly people: ReadonlyMap<HumanId, HostAccount.HostAccount>;
  readonly reviews: ReviewHost;
}

const refused = (why: string) => ({ _tag: "refused", why }) as const;
const away = { _tag: "unavailable" } as const;
/** What a failed try comes to: ask again as the same request, or a reason. A room has no words for the last ones, so it shows none. */
const failed = (error: SendFailed | Effect.Error<ReturnType<ReviewHost["look" | "approve"]>>) => {
  switch (error._tag) {
    case "HostUnavailable":
    case "WriteMayHaveApplied":
      return away;
    // It ended between the look for it and the write.
    case "ChangeRequestEnded":
    case "NoSuchChangeRequest":
      return refused("none");
    case "SendFailed":
      return error.reason === "unavailable" ? away : refused(error.reason);
    default:
      return refused("host");
  }
};

/** Answers one installed `approve` program. The project says who typed the line, by its own record of the job and never by what the program sends. */
export const approvals =
  (
    { name, version }: { readonly name: string; readonly version: string },
    { people, reviews }: Options,
  ) =>
  (host: Pick<PayingHost, "bind" | "typedBy">): approve.Approvals["Service"] => {
    const attempt = Effect.fnUntraced(
      function* ({ args: { commit, yes }, id }: Input) {
        const request: Parameters<PayingHost["bind"]> = [
          name,
          version,
          id,
          { _tag: "@wake", data: {} },
        ];
        // Each try has the project check the person's access again.
        yield* host.bind(...request);
        const typed = yield* host.typedBy(request);
        if (typed === "not typed") return refused("untyped");
        const account = people.get(typed.person);
        if (!account) return refused("account");
        if (!yes) return yield* reviews.look(commit);
        // Someone else can make a commit that starts with the same few characters.
        if (commit.length < 40) return refused("short");
        return yield* reviews.approve(account, commit, typed.job);
      },
      Effect.catch((error) => Effect.succeed(failed(error))),
      // A crash says nothing about the request, so the job asks again.
      Effect.catchDefect(() => Effect.succeed(away)),
    );
    return approve.Approvals.of({
      contract: approve.approve,
      call: (input) =>
        Program.ask(() => attempt(input)).pipe(
          Effect.catchTag("Refused", ({ reason }) => Effect.succeed(refused(reason))),
        ),
    });
  };

/** Installs the `approve` program. `reviews` is a plain argument, so the services that a runner hands to its programs never hold it. */
export const installApprovals = Effect.fn("fabrikalfa.approvals.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  options: Options,
) {
  const loaded = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", "approve"));
  if (!Pack.matches(loaded, approve)) return yield* new PackRefused({ reason: "mismatch" });
  const { program, version } = loaded;
  const answer = approvals(loaded, options);
  return {
    program,
    version,
    services: (host: Parameters<typeof answer>[0]) =>
      Effect.succeed(Context.make(approve.Approvals, answer(host))),
  };
});
