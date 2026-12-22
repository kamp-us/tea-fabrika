/** How a program starts inside a container, and the test that has to pass before the first one does. */
import { Effect, PlatformError, Predicate, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { type Guest, HOME, Refused } from "../values.ts";
import type { Computer } from "./computer.ts";
import { refused, rules } from "./rules.ts";
import { forceKillAfter, type Run } from "./tool.ts";

/** What a guest program's start exits with when the rules of its start are gone. */
const GONE = 97;
const GATE = `/usr/sbin/nft list table inet "$0" </dev/null >/dev/null || exit ${GONE}; exec "$@"`;

/** Root runs only the image's own programs, by absolute path, in an empty environment. */
export const asRoot = (name: string, args: ReadonlyArray<string>) => [
  "exec",
  "--interactive",
  "--user",
  "0",
  name,
  "/usr/bin/env",
  "-i",
  ...args,
];

/** The one way to the agent's user. `exec --user` alone would leave a way back to root's rights. */
const asAgent = (folder: string, args: ReadonlyArray<string>) => [
  "/usr/bin/setpriv",
  "--reuid=1000",
  "--regid=1000",
  "--clear-groups",
  "--bounding-set=-all",
  "--inh-caps=-all",
  "--no-new-privs",
  "--",
  "/usr/bin/env",
  "-i",
  `--chdir=${folder}`,
  `HOME=${HOME}`,
  "PATH=/usr/local/bin:/usr/bin:/bin",
  "LANG=C.UTF-8",
  ...args,
];

/** What `/proc/self/status` and `/proc/self/mounts` say when the agent's user has no rights and no shared folder. */
const RIGHTS = [
  /^Uid:\s+1000\s+1000\s+1000\s+1000$/m,
  /^Gid:\s+1000\s+1000\s+1000\s+1000$/m,
  /^Groups:[ \t]*$/m,
  ...["Inh", "Prm", "Eff", "Bnd", "Amb"].map((set) => new RegExp(`^Cap${set}:\\s+0+$`, "m")),
  /^NoNewPrivs:\s+1$/m,
  /^\S+ \/ \S+ ro[, ]/m,
];
const SHARED = /^\S+ \S+ (?:virtiofs|9p|fuse\S*) /m;

/**
 * Prints one line for each address: the first line its listener said, or how the connection failed. Linux takes a
 * refusal by a rule as final only at its second try, a second later, so the time limit is well past that.
 */
const CONNECT = `port=$1; shift
for a; do
  { m=$(/usr/bin/timeout 4 /usr/bin/bash -c 'exec 3<>"/dev/tcp/$0/$1" && read -r -t 1 x <&3 && echo "$x"' "$a" "$port" 2>&1)
    printf '%s %s\\n' "$a" "\${m//$'\\n'/ }"; } &
done
wait`;

/** Our rules refuse IPv4 with this. A closed port says "Connection refused" and a dropped packet says nothing. */
const REFUSED = /connect: No route to host/;
/** IPv6 may also be missing in the container, or have no way out. */
const CLOSED_V6 =
  /socket: Address family not supported by protocol|connect: (?:No route to host|Network is unreachable|Permission denied)/;
/** An address for documentation, so there is one IPv6 address to try where the computer has none. */
const SOME_V6 = "2001:db8::1";

/**
 * The start test. The agent's user must reach a listener on this computer, then root loads the rules, and then the
 * same call must be refused by those rules. It answers the name of the rules' table, which only this start has.
 */
export const prove = Effect.fn("container.prove")(function* (
  name: string,
  gateway: string,
  run: Run,
  computer: Computer,
) {
  const table = `kalfa_${SecureRandom.uuidV4Unsafe().replaceAll("-", "")}`;
  const word = SecureRandom.uuidV4Unsafe();
  const text = (args: ReadonlyArray<string>, input?: Parameters<Run>[1]) =>
    run(args, input).pipe(
      Effect.map(({ code, stdout }) => ({ code, out: new TextDecoder().decode(stdout) })),
    );
  const agent = (...args: ReadonlyArray<string>) => asAgent("/", args);
  const no = (reason: Refused["reason"], detail: string) => new Refused({ reason, detail });

  const rights = yield* text(
    asRoot(name, agent("/usr/bin/cat", "/proc/self/status", "/proc/self/mounts")),
  );
  if (
    rights.code !== 0 ||
    !RIGHTS.every((line) => line.test(rights.out)) ||
    SHARED.test(rights.out)
  )
    return yield* no("rights", "read as the agent's user");

  const own = yield* computer.addresses;
  const v4 = [
    ...new Set([gateway, ...own.flatMap((a) => (a.family === "IPv4" ? [a.address] : []))]),
  ];
  const v6 = [SOME_V6, ...own.flatMap((a) => (a.family === "IPv6" ? [a.address] : []))];
  const { port, visitors } = yield* computer.listen(word);
  const gate = ["/usr/bin/bash", "-c", GATE, table];
  const connect = Effect.fnUntraced(function* (
    first: ReadonlyArray<string>,
    to: ReadonlyArray<string>,
  ) {
    const { out } = yield* text(
      asRoot(name, [
        ...first,
        ...agent("/usr/bin/bash", "-c", CONNECT, "connect", String(port), ...to),
      ]),
    );
    return new Map(
      out.split("\n").map((line) => {
        const at = line.indexOf(" ");
        return [line.slice(0, at), line.slice(at + 1)] as const;
      }),
    );
  });

  if ((yield* connect([], v4)).get(gateway) !== word)
    return yield* no("unproven", "the gateway did not lead to this computer's listener");
  const before = yield* visitors;

  const networks = own.flatMap((a) => (a.family === "IPv4" ? [a.cidr] : []));
  const load = yield* run(asRoot(name, ["/usr/sbin/nft", "-f", "-"]), {
    stdin: Stream.make(new TextEncoder().encode(rules(table, gateway, networks))),
  });
  if (load.code !== 0) return yield* no("rules", `not loaded: ${load.stderr}`);

  const removed = yield* run(
    asRoot(name, [...gate, ...agent("/usr/sbin/nft", "delete", "table", "inet", table)]),
  );
  if (removed.code === 0) return yield* no("rights", "the agent's user removed the rules");

  const after = yield* connect(gate, [...v4, ...v6]);
  const open = [
    ...v4.filter((to) => !REFUSED.test(after.get(to) ?? "")),
    ...v6.filter((to) => !CLOSED_V6.test(after.get(to) ?? "")),
  ];
  if (open.length > 0 || (yield* visitors) !== before)
    return yield* no("reachable", `${open.length} of ${v4.length + v6.length} ways not refused`);

  const listed = yield* text(asRoot(name, ["/usr/sbin/nft", "list", "table", "inet", table]));
  if (listed.code !== 0 || refused(listed.out) < v4.length)
    return yield* no("rules", "the refusals were not counted by the rules");
  return table;
}, Effect.scoped);

/** The options of a command that mean the same inside a guest. */
const CARRIED = new Set(["stdin", "stdout", "stderr", "killSignal", "forceKillAfter"]);

/** A guest, for a start whose rules `prove` tested. */
export const guest = (
  name: string,
  table: string,
  tool: string,
  outer: ChildProcessSpawner.ChildProcessSpawner["Service"],
  run: Run,
): Guest => {
  const start = (folder: string, args: ReadonlyArray<string>) =>
    asRoot(name, ["/usr/bin/bash", "-c", GATE, table, ...asAgent(folder, args)]);
  return {
    spawner: ChildProcessSpawner.make((command) => {
      const refuse = (description: string) =>
        PlatformError.badArgument({ module: "Guest", method: "spawn", description });
      if (!ChildProcess.isStandardCommand(command))
        return refuse("a guest starts one program at a time, not a pipe");
      const { cwd, ...options } = command.options;
      const other = Object.entries(options).find(
        ([key, value]) => value !== undefined && !CARRIED.has(key),
      );
      if (other) return refuse(`a guest's program cannot be given ${other[0]}`);
      if (!command.args.every(Predicate.isString))
        return refuse("a guest's program cannot be given a secret argument");
      return outer.spawn(
        ChildProcess.make(tool, start(cwd ?? HOME, [command.command, ...command.args]), {
          forceKillAfter,
          ...options,
        }),
      );
    }),
    read: (args, limit, stdin) =>
      run(start(HOME, args), stdin ? { limit, stdin } : { limit }).pipe(
        Effect.flatMap(({ code, stdout }) =>
          code === 0
            ? Effect.succeed(stdout)
            : code === GONE
              ? new Refused({ reason: "rules", detail: "gone when a program was to start" })
              : new Refused({ reason: "failed", detail: `a guest's program ended with ${code}` }),
        ),
      ),
  } as Guest;
};
