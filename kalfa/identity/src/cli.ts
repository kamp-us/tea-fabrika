/**
 * `./cli`: the `identity` command and its one verb so far:
 *
 *   kalfa identity link <site>     links your account on the site: prints the site's code and address, waits for your yes there, then links it
 *
 * **Details**
 *
 * `command` takes the sites it knows, each as the layer of its `Accounts` adapter, and needs only `Membership`, `Device` and `Diagnostics` beside: no file
 * system and no Secrets, so it can write no file. It prints what `link` gives through `Console`, three lines in all, and reports each failure through
 * Diagnostics as one error at the whole repo, so `kalfa` ends 1. It catches only the failures `link` names: an interrupt or a defect passes through, so a
 * Ctrl-C is no failure. No line and no report holds a token: none reaches it. The site's code is printed once, on its line, and in no report.
 */
import * as Diagnostic from "@kalfa/diagnostics/Diagnostic";
import * as Diagnostics from "@kalfa/diagnostics/Diagnostics";
import { Console, Effect, type Layer, Option, Redacted, Schema, Stream } from "effect";
import { Argument, Command } from "effect/cli";

import type { Accounts } from "./Accounts.ts";
import type {
  AccountsUnavailable,
  AppRefused,
  ChangeRefused,
  DeviceUnavailable,
  IdentityUnavailable,
  NotAuthorized,
} from "./Errors.ts";
import { Site } from "./Ids.ts";
import { link as linking, type Linking } from "./Linking.ts";

const UnknownSite = Diagnostic.make("identity/unknown-site", {
  explain:
    "`kalfa identity link <site>` was given a name no site has. A site is named as its adapter names it, such as `github`: a lowercase letter, then up to 31 lowercase letters, digits and `-`. The message lists the sites this `kalfa` knows.",
});

const NotAuthorizedCode = Diagnostic.make("identity/not-authorized", {
  explain:
    "The site gave no account: you said no there, or the code ran out before you said yes. Nothing was linked. Run `kalfa identity link <site>` again for a new code.",
});

const SiteUnavailable = Diagnostic.make("identity/site-unavailable", {
  explain:
    "The site could not answer: it could not be reached, or it asked us to slow down. Nothing was linked. Run `kalfa identity link <site>` again in a while.",
});

const AppRefusedCode = Diagnostic.make("identity/app-refused", {
  explain:
    "The site said no to our app itself, not to you: its device flow is off in the app's settings there, it does not know the app's client id, or it answered in a way this kalfa does not read. Nothing was linked, and running the link again does not help until whoever runs the app fixes it. The hint says what to fix.",
});

const LinkRefused = Diagnostic.make("identity/link-refused", {
  explain:
    "The project did not take the link. Your human links one account per site; an account is linked to one human; and only a key of kind `human` that is in the project signs a link. The hint says which check said no. Nothing was linked.",
});

const DeviceUnavailableCode = Diagnostic.make("identity/device-unavailable", {
  explain:
    "This device could not sign the link: it holds no key of kind `human` here, or its key store did not sign. Nothing was linked.",
});

const Unavailable = Diagnostic.make("identity/unavailable", {
  explain:
    "The project's membership log could not be read or written, so nothing was linked. Run `kalfa identity link <site>` again once it answers.",
});

/**
 * Every code the `identity` command reports, each declared once.
 *
 * @category diagnostics
 */
export const codes: ReadonlyArray<Diagnostic.Declared> = [
  UnknownSite,
  NotAuthorizedCode,
  SiteUnavailable,
  AppRefusedCode,
  LinkRefused,
  DeviceUnavailableCode,
  Unavailable,
];

/** Every report points at the whole repo: no file is wrong. */
const REPO: Diagnostic.Place = { _tag: "repo", path: "." };

/** The command a person runs again, for a hint. */
const again = (site: Site): string => `\`kalfa identity link ${site}\``;

/** What the person reads for each value `link` gives. */
const print = (site: Site) => (value: Linking) =>
  value._tag === "show"
    ? Effect.andThen(
        Console.log(
          `To link your ${site} account, open ${value.address} and enter the code ${Redacted.value(value.code)}.`,
        ),
        Console.log(`Waiting for you to say yes on ${site}.`),
      )
    : Console.log(`Linked ${site} account ${value.account.id} to you.`);

/** The hint for each reason the project refuses a link. */
const refusedHint = (site: Site, reason: ChangeRefused["reason"]): string => {
  switch (reason) {
    case "SiteLinked":
      return `Your human links an account on ${site} already: one account per site, so there is nothing to do.`;
    case "AccountKnown":
      return `Another human in this project links this ${site} account. Sign in on ${site} as your own account, then run ${again(site)} again.`;
    case "NotCreated":
      return "There is no project here yet: create it, or join one with `kalfa identity accept`.";
    case "UnknownKey":
    case "KeyOut":
      return "This device's key is not in the project: join it with `kalfa identity accept`, then run the link again.";
    case "NotHuman":
      return "This device's key is not of kind `human`, and only a human's key links an account: run the link on a device of yours.";
    default:
      return `The project said \`${reason}\`. Run ${again(site)} again; if it says the same, ask whoever runs the project.`;
  }
};

/** The message and hint for each reason a site refuses our app: each hint names what whoever runs the app fixes. */
const appRefusedWords = (
  site: Site,
  reason: AppRefused["reason"],
): readonly [message: string, hint: string] => {
  switch (reason) {
    case "switchedOff":
      return [
        `${site} has device flow switched off for our app.`,
        `Whoever runs our app on ${site} switches on device flow in the app's settings there, then run ${again(site)} again.`,
      ];
    case "unknownApp":
      return [
        `${site} does not know our app by the client id this kalfa runs with.`,
        `Whoever set up this kalfa checks that its client id for ${site} is the one the app's settings on ${site} show, then run ${again(site)} again.`,
      ];
    case "unexpected":
      return [
        `${site} answered in a way this kalfa does not read.`,
        `Update kalfa and run ${again(site)} again; if it says the same, report it with the time it happened.`,
      ];
  }
};

/** One error report for each failure `link` names. */
const reportFailure = (
  site: Site,
  failure:
    | NotAuthorized
    | AccountsUnavailable
    | AppRefused
    | ChangeRefused
    | DeviceUnavailable
    | IdentityUnavailable,
) => {
  const error = (code: Diagnostic.Declared, message: string, hint: string) =>
    Diagnostics.report(code, { severity: "error", message, place: REPO, hint });

  switch (failure._tag) {
    case "NotAuthorized":
      return failure.reason === "denied"
        ? error(
            NotAuthorizedCode,
            `${site} said no: you did not let our app in.`,
            `Run ${again(site)} again, and say yes on ${site}.`,
          )
        : error(
            NotAuthorizedCode,
            `The code ran out before you said yes on ${site}.`,
            `Run ${again(site)} again for a new code, and enter it soon.`,
          );
    case "AccountsUnavailable":
      return failure.reason === "unreachable"
        ? error(
            SiteUnavailable,
            `${site} could not be reached.`,
            `Check your connection, then run ${again(site)} again.`,
          )
        : error(
            SiteUnavailable,
            `${site} asked us to slow down.`,
            `Wait a few minutes, then run ${again(site)} again.`,
          );
    case "AppRefused":
      return error(AppRefusedCode, ...appRefusedWords(site, failure.reason));
    case "ChangeRefused":
      return error(
        LinkRefused,
        `The project did not take the link of your ${site} account: \`${failure.reason}\`.`,
        refusedHint(site, failure.reason),
      );
    case "DeviceUnavailable":
      return failure.reason === "missing"
        ? error(
            DeviceUnavailableCode,
            "This device holds no key of kind `human` to sign the link with.",
            "Join the project from this device with `kalfa identity accept`, then run the link again.",
          )
        : error(
            DeviceUnavailableCode,
            "This device's key store did not sign the link.",
            `Unlock the key store, then run ${again(site)} again.`,
          );
    case "IdentityUnavailable":
      return error(
        Unavailable,
        "The project's membership log could not be read or written.",
        `Run ${again(site)} again once the app is running and reachable.`,
      );
  }
};

/** The site names a person may type, for a hint: each in backticks, joined with commas. */
const named = (sites: ReadonlyMap<Site, unknown>): string =>
  [...sites.keys()].map((site) => `\`${site}\``).join(", ");

/** `identity link <site>`. */
const linkCommand = (sites: ReadonlyMap<Site, Layer.Layer<Accounts>>) =>
  Command.make(
    "link",
    {
      site: Argument.String("site").pipe(
        Argument.withDescription("The site your account is on, as `github`"),
      ),
    },
    ({ site }) =>
      Effect.gen(function* () {
        const found = Option.flatMap(Schema.decodeUnknownOption(Site)(site), (name) =>
          Option.map(Option.fromNullishOr(sites.get(name)), (layer) => ({ name, layer })),
        );

        if (Option.isNone(found)) {
          return yield* Diagnostics.report(UnknownSite, {
            severity: "error",
            message: `No site is named \`${site}\`.`,
            place: REPO,
            hint:
              sites.size === 0
                ? "This `kalfa` knows no site yet."
                : `The sites are ${named(sites)}.`,
          });
        }

        const { name, layer } = found.value;

        return yield* Stream.runForEach(linking, print(name)).pipe(
          Effect.provide(layer),
          Effect.catchTags({
            NotAuthorized: (failure) => reportFailure(name, failure),
            AccountsUnavailable: (failure) => reportFailure(name, failure),
            AppRefused: (failure) => reportFailure(name, failure),
            ChangeRefused: (failure) => reportFailure(name, failure),
            DeviceUnavailable: (failure) => reportFailure(name, failure),
            IdentityUnavailable: (failure) => reportFailure(name, failure),
          }),
        );
      }),
  ).pipe(
    Command.withDescription(
      "Link your account on another site: prints a code to enter there, waits for your yes, then links it",
    ),
  );

/**
 * The `identity` command, over the sites it knows: each site's name and the layer of its `Accounts` adapter.
 *
 * @category commands
 */
export const command = (options: { readonly sites: ReadonlyMap<Site, Layer.Layer<Accounts>> }) =>
  Command.make("identity").pipe(
    Command.withDescription("Who is acting: link your account on another site"),
    Command.withSubcommands([linkCommand(options.sites)]),
  );
