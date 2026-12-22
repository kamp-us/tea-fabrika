import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import { opener } from "./Opener.ts";

// Plants: open over SSH; take a failed opener for an open page; hand the link to a shell.
it.effect.prop(
  "P12 the system's own opener gets the link as one argument, once, and only where the person sits",
  {
    platform: Arbitrary.schema(Schema.Literals(["darwin", "linux", "win32", "freebsd"])),
    ssh: Arbitrary.schema(Schema.Literals(["", "SSH_CONNECTION", "SSH_TTY"])),
    exit: Arbitrary.schema(Schema.Literals(["opened", "failed", "missing"])),
  },
  ({ platform, ssh, exit }) =>
    Effect.gen(function* () {
      const link = "https://mini.local:8443/approve#a_b-c&d";
      const ran: string[][] = [];
      const open = opener(
        (...args) =>
          Effect.sync(() => {
            ran.push(args);
            return { opened: 0, failed: 4, missing: undefined }[exit];
          }),
        platform,
        ssh ? { [ssh]: "10.0.0.2 50000 10.0.0.1 22" } : {},
      );
      const command =
        platform === "darwin" ? "open" : platform === "linux" ? "xdg-open" : undefined;
      const here = !ssh && command !== undefined;
      expect(yield* open(link)).toBe(here && exit === "opened");
      expect(ran).toEqual(here ? [[command, link]] : []);
    }),
);
