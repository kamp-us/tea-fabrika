/** How a program starts inside a container, and the test that has to pass before the first one does. */
import { Effect, PlatformError, Predicate, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { type Guest, HOME, Refused, type Spec } from "../values.ts";
import type { Computer } from "./computer.ts";
import { refused, rules } from "./rules.ts";
import { type Ended, forceKillAfter, type Run } from "./tool.ts";

/**
 * The check before a program: without the rules of this start it says so on error output, exits with 97 and starts
 * nothing. What `nft` says comes after that line, from a second look. To keep the words of the first would take a pipe,
 * and a bash that cannot make one goes on as if `nft` had found the rules.
 */
const gate = (passed = "") =>
  `/usr/sbin/nft list table inet "$0" </dev/null >/dev/null 2>&1 || {
  printf 'kalfa: the rules are gone, so no program was started\\n' >&2
  /usr/sbin/nft list table inet "$0" </dev/null >/dev/null
  exit 97; }
${passed}exec "$@"`;
const GATE = gate();
/**
 * The same check, which also says when it lets the program start. So the first line of the two is always the check's
 * own: a program may end with 97 and say either line, but it comes too late to be believed.
 */
export const TOLD = gate("printf 'kalfa: the rules are there\\n' >&2\n");
/**
 * Whether the check of a start with `TOLD` found no rules, so that nothing started. The tool may put half a line, or the
 * command it runs, before the check's own. So "there" counts anywhere before, and "gone" has to start a line.
 */
export const gone = ({ code, stderr }: Ended) => {
  const at = stderr.search(/^kalfa: the rules are gone/m);
  return code === 97 && at >= 0 && !stderr.slice(0, at).includes("kalfa: the rules are there");
};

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

/** Holds a program to the limit on processes, soft and hard. Nothing in the container has the right to raise it again. */
export const limited = ({ processes }: Pick<Spec, "processes">) => [
  "/usr/bin/prlimit",
  `--nproc=${processes}:${processes}`,
];

const FILTER = "/usr/lib/kalfa/vsock-filter.bpf";
/**
 * The one way to the agent's user. `exec --user` alone would leave a way back to root's rights. The limit on processes is
 * set first, while the program is still root's, whom Linux never holds to one.
 */
export const asAgent = (
  spec: Pick<Spec, "processes">,
  folder: string,
  args: ReadonlyArray<string>,
) => [
  ...limited(spec),
  "/usr/bin/setpriv",
  "--reuid=1000",
  "--regid=1000",
  "--clear-groups",
  "--bounding-set=-all",
  "--inh-caps=-all",
  "--no-new-privs",
  `--seccomp-filter=${FILTER}`,
  "--",
  "/usr/bin/env",
  "-i",
  `--chdir=${folder}`,
  `HOME=${HOME}`,
  "PATH=/usr/local/bin:/usr/bin:/bin",
  "LANG=C.UTF-8",
  ...args,
];

/**
 * Whether the image was built without the filter, by a plain look for the file as root, who starts without it. What a
 * failed program printed is never read for this. A look that did not finish says no.
 */
export const unfiltered = (name: string, run: Run) =>
  run(asRoot(name, ["/usr/bin/bash", "--norc", "-c", '[ -f "$0" ] || echo missing', FILTER])).pipe(
    Effect.map(
      ({ code, stdout }) => code === 0 && new TextDecoder().decode(stdout) === "missing\n",
    ),
    Effect.orElseSucceed(() => false),
  );

/**
 * Prints whether the agent's user can open an ordinary socket, a vsock channel and io_uring, which could open one another
 * way, or the number of the error. Then that user's rights, the mounts, and every place outside `/proc` where it may write.
 */
const LOOK = `/usr/bin/perl -e '
  sub told { $_[0] ? "open" : $! + 0 }
  print "ordinary ", told(socket A, 1, 1, 0), ", vsock ", told(socket B, 40, 1, 0);
  $_ = "\\0" x 120; print ", io_uring ", told(syscall(425, 1, $_) >= 0), "\\n"' || exit
/usr/bin/cat /proc/self/status /proc/self/mounts || exit
/usr/bin/find / -path /proc -prune -o ! -type l ! -type c -writable -printf 'writable %p\\n' -prune 2>/dev/null
echo "looked $?"`;
/** Where the agent's user may write. No program root runs reads from these. The last is Linux's own, for message queues. */
const PLACES = [HOME, "/tmp", "/dev/shm", "/dev/mqueue"];

/** What `/proc/self/status` and `/proc/self/mounts` say when the agent's user has no rights and no shared folder. */
const RIGHTS = [
  /^Uid:\s+1000\s+1000\s+1000\s+1000$/m,
  /^Gid:\s+1000\s+1000\s+1000\s+1000$/m,
  /^Groups:[ \t]*$/m,
  ...["Inh", "Prm", "Eff", "Bnd", "Amb"].map((set) => new RegExp(`^Cap${set}:\\s+0+$`, "m")),
  /^NoNewPrivs:\s+1$/m,
  /^\S+ \/ \S+ ro[, ]/m,
  // The look found the places that are always there. It ends with 1 where a folder is closed to this user.
  new RegExp(`^writable ${HOME}$`, "m"),
  /^writable \/tmp$/m,
  /^looked [01]$/m,
];
/** The first line of the look, and only there: a file's name could put such a line further down. */
const CHANNELS = /^ordinary (\w+), vsock (\w+), io_uring (\w+)\n/;
const SHARED = /^\S+ \S+ (?:virtiofs|9p|fuse\S*) /m;

/**
 * Prints one line for each address: the first line its listener said, or how the connection failed. Linux takes a
 * refusal by a rule as final only at its second try, a second later, so the time limit is well past that.
 */
const CONNECT = `port=$1; shift
for a; do
  { m=$(/usr/bin/timeout 4 /usr/bin/bash --norc -c 'exec 3<>"/dev/tcp/$0/$1" && read -r -t 1 x <&3 && echo "$x"' "$a" "$port" 2>&1)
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
  spec: Spec,
  gateway: string,
  run: Run,
  computer: Computer,
) {
  const { name } = spec;
  const table = `kalfa_${SecureRandom.uuidV4Unsafe().replaceAll("-", "")}`;
  const word = SecureRandom.uuidV4Unsafe();
  /**
   * What a probe printed. One that did not run proves nothing, so each probe also has to print something only a real run
   * can, and an exit code alone never counts.
   */
  const probe = (args: ReadonlyArray<string>) =>
    run(args).pipe(
      Effect.flatMap((ended) =>
        ended.code === 0
          ? Effect.succeed(new TextDecoder().decode(ended.stdout))
          : no(
              gone(ended) ? "rules" : "failed",
              `a probe of the start test ended with ${ended.code}`,
            ),
      ),
    );
  // Bash reads `~/.bashrc` even for one command, if its input is a socket, and a program may have left one.
  const shell = (...args: ReadonlyArray<string>) =>
    asAgent(spec, "/", ["/usr/bin/bash", "--norc", "-c", ...args]);
  const no = (reason: Refused["reason"], detail: string) => new Refused({ reason, detail });

  const rights = yield* probe(asRoot(name, shell(LOOK)));
  if (!RIGHTS.every((line) => line.test(rights)) || SHARED.test(rights))
    return yield* no("rights", "read as the agent's user");
  const writable = [...rights.matchAll(/^writable (.*)$/gm)].map(([, place = ""]) => place);
  const wrong = writable.find((place) => !PLACES.includes(place));
  if (wrong !== undefined) return yield* no("rights", `the agent's user may write to ${wrong}`);

  // 129 is the filter's own error. Any other says that something else refused, which proves nothing of the filter.
  const [, ordinary, ...others] = CHANNELS.exec(rights) ?? [];
  if (ordinary !== "open")
    return yield* no("failed", "the check for a vsock channel did not finish");
  if (others.some((said) => said !== "129"))
    return yield* no(
      "rights",
      `not both refused by the filter: vsock ${others.join(", io_uring ")}`,
    );

  const own = yield* computer.addresses;
  const v4 = [
    ...new Set([gateway, ...own.flatMap((a) => (a.family === "IPv4" ? [a.address] : []))]),
  ];
  const v6 = [SOME_V6, ...own.flatMap((a) => (a.family === "IPv6" ? [a.address] : []))];
  const { port, visitors } = yield* computer.listen(word);
  const checked = ["/usr/bin/bash", "-c", TOLD, table];
  const connect = Effect.fnUntraced(function* (
    first: ReadonlyArray<string>,
    to: ReadonlyArray<string>,
  ) {
    const out = yield* probe(
      asRoot(name, [...first, ...shell(CONNECT, "connect", String(port), ...to)]),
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
  if (before < 1) return yield* no("unproven", "the listener counted no visitor");

  const networks = own.flatMap((a) => (a.family === "IPv4" ? [a.cidr] : []));
  const load = yield* run(asRoot(name, ["/usr/sbin/nft", "-f", "-"]), {
    stdin: Stream.make(new TextEncoder().encode(rules(table, gateway, networks))),
  });
  if (load.code !== 0) return yield* no("rules", `not loaded: ${load.stderr}`);

  const remove = `/usr/sbin/nft delete table inet ${table} 2>&1; echo "ended $?"`;
  const removed = yield* probe(asRoot(name, [...checked, ...shell(remove)]));
  if (/^ended 0$/m.test(removed)) return yield* no("rights", "the agent's user removed the rules");
  // A program that did not start ends with 126 or 127. nft 1.0.9 says "Operation not permitted" and ends with 1. Of nft
  // 1.1.3 in Apple's guest only an end other than 0 is known, so any other end and a few more words count too.
  if (
    !/^ended (?!12[67]$)\d+$/m.test(removed) ||
    !/not permitted|permission denied|must be root/i.test(removed)
  )
    return yield* no("failed", "the try to remove the rules did not run");

  const after = yield* connect(checked, [...v4, ...v6]);
  const open = [
    ...v4.filter((to) => !REFUSED.test(after.get(to) ?? "")),
    ...v6.filter((to) => !CLOSED_V6.test(after.get(to) ?? "")),
  ];
  if (open.length > 0 || (yield* visitors) !== before)
    return yield* no("reachable", `${open.length} of ${v4.length + v6.length} ways not refused`);

  const listed = yield* probe(asRoot(name, ["/usr/sbin/nft", "list", "table", "inet", table]));
  if (refused(listed) < v4.length)
    return yield* no("rules", "the refusals were not counted by the rules");
  return table;
}, Effect.scoped);

/** The options of a command that mean the same inside a guest. */
const CARRIED = new Set(["stdin", "stdout", "stderr", "killSignal", "forceKillAfter"]);

/** `env`, which starts every program, takes such a name for a variable, and the next word for the program. */
const NAMED = "a guest's program cannot have = in its name";

/** A guest, for a start whose rules `prove` tested. */
export const guest = (
  spec: Spec,
  table: string,
  tool: string,
  outer: ChildProcessSpawner.ChildProcessSpawner["Service"],
  run: Run,
  closed: () => boolean,
): Guest => {
  const start = (check: string, folder: string, args: ReadonlyArray<string>) =>
    asRoot(spec.name, ["/usr/bin/bash", "-c", check, table, ...asAgent(spec, folder, args)]);
  return {
    spawner: ChildProcessSpawner.make((command) =>
      Effect.suspend(() => {
        const refuse = (description: string) =>
          PlatformError.badArgument({ module: "Guest", method: "spawn", description });
        if (closed()) return refuse("the guest's scope has closed");
        if (!ChildProcess.isStandardCommand(command))
          return refuse("a guest starts one program at a time, not a pipe");
        if (command.command.includes("=")) return refuse(NAMED);
        const { cwd, ...options } = command.options;
        const other = Object.entries(options).find(
          ([key, value]) => value !== undefined && !CARRIED.has(key),
        );
        if (other) return refuse(`a guest's program cannot be given ${other[0]}`);
        if (!command.args.every(Predicate.isString))
          return refuse("a guest's program cannot be given a secret argument");
        return outer.spawn(
          ChildProcess.make(tool, start(GATE, cwd ?? HOME, [command.command, ...command.args]), {
            forceKillAfter,
            ...options,
          }),
        );
      }),
    ),
    read: (args, limit, stdin) =>
      Effect.suspend(() =>
        closed()
          ? new Refused({ reason: "failed", detail: "the guest's scope has closed" })
          : args[0].includes("=")
            ? new Refused({ reason: "failed", detail: NAMED })
            : run(start(TOLD, HOME, args), stdin ? { limit, stdin } : { limit }),
      ).pipe(
        Effect.flatMap((ended) =>
          ended.code === 0
            ? Effect.succeed(ended.stdout)
            : gone(ended)
              ? new Refused({ reason: "rules", detail: "gone when a program was to start" })
              : new Refused({
                  reason: "failed",
                  detail: `a guest's program ended with ${ended.code}`,
                }),
        ),
      ),
  } as Guest;
};
