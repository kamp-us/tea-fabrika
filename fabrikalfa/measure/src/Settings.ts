/** What this command reads from the `[measure]` table of `.kalfa/kalfa.toml`. `main.ts` joins GitHub's own settings to it. */
import { Setting } from "@kalfa/config";
import { Schema } from "effect";

const Points = Schema.Int.check(Schema.isGreaterThan(0));

const Repository = Schema.String.check(
  Schema.isPattern(/^[\w.-]+\/[\w.-]+$/u, { message: "Expected `owner/name`." }),
);

export const all = [
  Setting.make("measure.repository", Repository).pipe(
    Setting.withDefault("kamp-us/tea-fabrika"),
    Setting.withDescription("Which GitHub repository is read."),
  ),
  Setting.make("measure.folder", Schema.NonEmptyString).pipe(
    Setting.withDefault("~/.kalfa/measure"),
    Setting.withDescription("The folder of the saved file. A leading `~/` is your home folder."),
  ),
  Setting.make("measure.most-points", Points).pipe(
    Setting.withDefault(400),
    Setting.withDescription("A read stops asking once it has spent this many GraphQL points."),
  ),
  Setting.make("measure.most-points-an-hour", Points).pipe(
    Setting.withDefault(600),
    Setting.withDescription("No request leaves once this many points went in the last hour."),
  ),
  Setting.make("measure.keep-free", Points).pipe(
    Setting.withDefault(1000),
    Setting.withDescription(
      "No request leaves when the account has this many points left or fewer.",
    ),
  ),
  Setting.make("measure.shortest-gap", Setting.DurationText).pipe(
    Setting.withDefault("5 minutes"),
    Setting.withDescription("A second read within this time answers from the file."),
  ),
  Setting.make("measure.keep", Setting.DurationText).pipe(
    Setting.withDefault("14 days"),
    Setting.withDescription("Merges older than this leave the file."),
  ),
] as const;
