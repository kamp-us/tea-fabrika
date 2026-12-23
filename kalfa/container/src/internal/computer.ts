/**
 * What this package needs of the computer the tool runs on: for the start test its addresses and a listener a guest can
 * try, and for the container service the folder its data is in.
 */
import { stat } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { networkInterfaces, userInfo } from "node:os";
import { join } from "node:path";

import { Effect, type Scope } from "effect";

import { Refused } from "../values.ts";

interface Address {
  readonly address: string;
  readonly family: "IPv4" | "IPv6";
  /** The address with the length of its network, as `192.0.2.7/24`. */
  readonly cidr: string;
}

interface Listener {
  readonly port: number;
  /** How many have connected so far. */
  readonly visitors: Effect.Effect<number>;
}

export interface Computer {
  /** Where the container service keeps its data if it is told no other folder. */
  readonly data: string;
  /** Whether this path is a folder right now. */
  readonly there: (path: string) => Effect.Effect<boolean>;
  /** Its addresses right now, without loopback and without IPv6 addresses that need an interface's name. */
  readonly addresses: Effect.Effect<ReadonlyArray<Address>>;
  /** Listens on every address, on a free port. It says `word` to each visitor, reads nothing and hangs up. */
  readonly listen: (word: string) => Effect.Effect<Listener, Refused, Scope.Scope>;
}

export const computer: Computer = {
  // The tool asks the system for the account's home, and not `HOME`.
  data: join(userInfo().homedir, "Library/Application Support/com.apple.container"),
  there: (path) =>
    Effect.promise(() =>
      stat(path).then(
        (found) => found.isDirectory(),
        () => false,
      ),
    ),
  addresses: Effect.sync(() =>
    Object.values(networkInterfaces())
      .flatMap((all) => all ?? [])
      .flatMap(({ address, family, cidr, internal }) =>
        internal || cidr === null || /^fe80:/i.test(address) ? [] : [{ address, family, cidr }],
      ),
  ),
  listen: (word) =>
    Effect.acquireRelease(
      Effect.callback<Listener & { readonly close: () => void }, Refused>((resume) => {
        const open = new Set<Socket>();
        let visitors = 0;
        const server = createServer((socket) => {
          visitors += 1;
          open.add(socket);
          socket.on("close", () => open.delete(socket));
          // A visitor that hangs up first is still a visitor.
          socket.on("error", () => socket.destroy());
          socket.end(`${word}\n`);
        });
        server.on("error", (cause) =>
          resume(Effect.fail(new Refused({ reason: "unproven", detail: cause.message }))),
        );
        // With no address, Node listens on every IPv6 and IPv4 address, or on IPv4 alone where there is no IPv6.
        server.listen(0, () => {
          const at = server.address();
          resume(
            Effect.succeed({
              port: typeof at === "object" && at !== null ? at.port : 0,
              visitors: Effect.sync(() => visitors),
              close: () => {
                server.close();
                for (const socket of open) socket.destroy();
              },
            }),
          );
        });
      }),
      ({ close }) => Effect.sync(close),
    ),
};
