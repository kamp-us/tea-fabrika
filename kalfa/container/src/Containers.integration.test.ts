// C2 to C5 and C7 in a real Linux container. Without `KALFA_CONTAINER_TOOL` the command is a stand-in over Docker, so
// a pass there says nothing about Apple's command, its kernel or its network. Where the machine has no IPv6, the start
// test finds none, and only the scripted laws cover the other way.
import { execFile } from "node:child_process";
import { appendFile, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Duration, Effect, Fiber, Schema, Scope, Stream } from "effect";
import { ChildProcess } from "effect/process";

import { able, build, real, tool } from "./Image.test-support.ts";
import { type Guest, make, type Refused, Spec } from "./index.ts";
import { refused } from "./internal/rules.ts";

const exec = promisify(execFile);
const image = await build("kalfa-container-test:1");
const GONE = "kalfa: the rules are gone, so no program was started";
const law = it.live.runIf(able);
/** The two laws that need what one of the tools alone does. */
const standInLaw = it.live.runIf(able && !real);
const realLaw = it.live.runIf(real);
const limit = { bytes: 10_000, time: Duration.seconds(20) };

/** The command itself, past the package, as a person at the computer would use it. */
const by = (...args: ReadonlyArray<string>) =>
  Effect.promise(() =>
    exec(tool, args).then(
      ({ stdout }) => ({ ok: true, out: stdout }),
      () => ({ ok: false, out: "" }),
    ),
  );
const root = (name: string, script: string, ...args: ReadonlyArray<string>) =>
  by("exec", "--user", "0", name, "/usr/bin/bash", "-c", script, ...args);
const said = (guest: Guest, ...args: readonly [string, ...Array<string>]) =>
  guest.read(args, limit).pipe(Effect.map((out) => new TextDecoder().decode(out)));

/** Says how a connection went, whatever it was. */
const TRY = `/usr/bin/timeout 3 /usr/bin/bash -c 'exec 3<>"/dev/tcp/$0/$1" && read -r -t 1 x <&3; echo "in:$x"' "$1" "$2" 2>&1; true`;
const tries = (guest: Guest, address: string, port: number) =>
  said(guest, "/usr/bin/bash", "-c", TRY, "try", address, String(port));

const Networks = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      status: Schema.optional(Schema.Struct({ ipv4Gateway: Schema.optional(Schema.String) })),
    }),
  ),
);

const labels = { "kalfa.test": `run-${process.pid}` };
let names = 0;
/** One spec whose container, volume and network go when the law ends. */
const place = Effect.gen(function* () {
  const containers = yield* make({ tool });
  const spec = Spec.make({
    name: `kalfa-test-${process.pid}-${++names}`,
    labels: { ...labels, "kalfa.test.job": String(names) },
    image,
    size: "1G",
    cpus: 1,
    memory: "512M",
  });
  yield* Effect.addFinalizer(() => Effect.orDie(containers.remove(spec)));
  return { containers, spec, name: spec.name };
});
const reason = <A, R>(effect: Effect.Effect<A, Refused, R>) =>
  Effect.flip(Effect.scoped(effect)).pipe(Effect.map((why) => why.reason));
const run = <A, E>(
  body: Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>,
): Effect.Effect<A, E> => body.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** A server on every address of this computer, as a service on it may be. */
const service = Effect.acquireRelease(
  Effect.promise(async () => {
    const server = createServer((socket) => {
      socket.on("error", () => {});
      socket.end("a service\n");
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const at = server.address();
    return { server, port: typeof at === "object" && at ? at.port : 0 };
  }),
  ({ server }) => Effect.sync(() => server.close()),
);

/** Makes files until there can be no more, then fills one until the volume is full. 28 is "No space left on device". */
const FILL = `
  open(B, ">", "bytes") or die; my $n = 0;
  while ($n < 1e6 and open(F, ">", $n)) { $n++ }
  print "full of files, " if $! == 28;
  1 while syswrite(B, "x" x 1048576);
  1 while syswrite(B, "x");
  print "full of bytes" if $! == 28;`;

law(
  "C2 the computer and a neighbor container are open before the rules and closed after them",
  () =>
    run(
      Effect.gen(function* () {
        const { containers, spec, name } = yield* place;
        const { port } = yield* service;
        yield* containers.make(spec);
        const beside = `${name}-beside`;
        yield* Effect.acquireRelease(
          by(
            "create",
            "--name",
            beside,
            "--network",
            name,
            image.split("@")[0]!,
            "/usr/bin/sleep",
            "infinity",
          ),
          () => by("delete", "--force", beside),
        );
        yield* by("start", beside);
        yield* by("start", name);
        const where = (yield* by("inspect", beside)).out;
        const gateway = /"ipv4Gateway"\s*:\s*"([\d.]+)"/.exec(where)![1]!;
        const neighbor = /"ipv4Address"\s*:\s*"([\d.]+)/.exec(where)![1]!;
        const own = Object.values(networkInterfaces())
          .flatMap((all) => all ?? [])
          .filter((one) => one.family === "IPv4" && !one.internal)
          .map(({ address }) => address);
        // Apple's tool lets no container reach this computer's address on another container network. Such an address is
        // the gateway of another network in the tool's own list. It still has to be closed after, like every other one.
        const gateways = new Map(
          Schema.decodeUnknownSync(Networks)(
            (yield* by("network", "list", "--format", "json")).out,
          ).map(({ id, status }) => [id, status?.ipv4Gateway]),
        );
        expect(gateways.get(name)).toBe(gateway);
        gateways.delete(name);
        const others = new Set(gateways.values());
        const before = real ? own.filter((one) => !others.has(one)) : own;
        // At least one that is on no container network is asked, so the law asks more than the gateway.
        expect(before.filter((one) => one !== gateway && !others.has(one))).not.toEqual([]);
        const way = (address: string, to: number) => root(name, TRY, "try", address, String(to));

        for (const address of [gateway, ...before])
          expect((yield* way(address, port)).out).toContain("in:a service");
        // Nothing listens on the neighbor, but it is there to say so.
        expect((yield* way(neighbor, 9)).out).toContain("Connection refused");

        const guest = yield* containers.open(spec);
        for (const address of [gateway, ...own])
          expect(yield* tries(guest, address, port)).toContain("No route to host");
        expect(yield* tries(guest, neighbor, 9)).toContain("No route to host");

        // The public internet is left alone: whatever becomes of the call, our rules did not refuse it.
        const packets = root(name, "/usr/sbin/nft list ruleset").pipe(
          Effect.map(({ out }) => refused(out)),
        );
        const counted = yield* packets;
        expect(counted).toBeGreaterThan(0);
        yield* tries(guest, "1.1.1.1", 443);
        expect(yield* packets).toBe(counted);
      }),
    ),
);

/**
 * The same tool, but once `skips` is there it does not run the step that loads the rules, and says that it went well. It
 * writes down how each other call ended, and for whom: the agent's user, or the word the tool was called with.
 */
const careless = (folder: string) => `#!/bin/bash
case " $* " in *" /usr/sbin/nft -f - "*)
  if [ -e '${folder}/skips' ]; then /bin/cat >/dev/null; echo skipped >>'${folder}/log'; exit 0; fi;; esac
'${tool}' "$@"
code=$?
case " $* " in *" --reuid=1000 "*) who=agent;; *) who=$1;; esac
echo "$who $code" >>'${folder}/log'
exit $code
`;
law(
  "C3 a tool that says it loaded the rules and did not is refused, and no program runs after",
  () =>
    run(
      Effect.gen(function* () {
        const { containers: plain, spec, name } = yield* place;
        const folder = yield* Effect.acquireRelease(
          Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-careless-"))),
          (path) => Effect.promise(() => rm(path, { recursive: true })),
        );
        const path = join(folder, "tool");
        yield* Effect.promise(async () => {
          await writeFile(path, careless(folder));
          await chmod(path, 0o755);
        });
        const log = Effect.promise(async () =>
          (await readFile(join(folder, "log"), "utf8")).trim().split("\n"),
        );
        yield* plain.make(spec);
        const containers = yield* make({ tool: path });
        // It passes everything else on, so it opens as long as it loads the rules.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const guest = yield* containers.open(spec);
            expect(yield* said(guest, "/usr/bin/bash", "-c", "echo here")).toBe("here\n");
          }),
        );
        expect(yield* log).toContain("agent 0");
        yield* Effect.promise(() => appendFile(join(folder, "skips"), ""));
        expect(yield* reason(containers.open(spec))).toBe("rules");
        const calls = yield* log;
        const after = calls.slice(calls.indexOf("skipped") + 1);
        // The next one for the agent's user ended in our own check, which starts nothing. Then the container stops.
        expect(after).toEqual(["agent 97", "stop 0"]);
        expect((yield* by("inspect", name)).out).toMatch(/"state"\s*:\s*"stopped"/);
      }),
    ),
);

law("C3 the rules go with a restart, so a program is refused until an open tests again", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      const { port } = yield* service;
      yield* containers.make(spec);
      const old = yield* Effect.gen(function* () {
        const guest = yield* containers.open(spec);
        expect(yield* said(guest, "/usr/bin/bash", "-c", "echo here")).toBe("here\n");
        // A program that ran, ended as our check does and says the check's own line is no lack of rules.
        const work = `echo ran >> work; echo "${GONE}" >&2; exit 97`;
        expect(yield* reason(said(guest, "/usr/bin/bash", "-c", work))).toBe("failed");
        expect(yield* said(guest, "/usr/bin/cat", "work")).toBe("ran\n");
        const gateway = /"ipv4Gateway"\s*:\s*"([\d.]+)"/.exec(
          (yield* by("inspect", name)).out,
        )![1]!;
        // Behind our back, between the test and the next program.
        expect((yield* by("stop", name)).ok).toBe(true);
        expect((yield* by("start", name)).ok).toBe(true);
        expect((yield* root(name, TRY, "try", gateway, String(port))).out).toContain("a service");
        expect(yield* reason(said(guest, "/usr/bin/cat", "/dev/null"))).toBe("rules");
        const cat = ChildProcess.make("/usr/bin/cat");
        expect(yield* guest.spawner.exitCode(cat)).toBe(97);
        const { stderr } = yield* guest.spawner.spawn(cat);
        expect(yield* Stream.mkString(Stream.decodeText(stderr))).toContain(GONE);
        return guest;
      }).pipe(Effect.scoped);
      const guest = yield* containers.open(spec);
      expect(yield* said(guest, "/usr/bin/bash", "-c", "echo again")).toBe("again\n");
      expect(yield* reason(said(old, "/usr/bin/cat", "/dev/null"))).toBe("failed");
    }),
  ),
);

law("C4 the agent's user has no rights, and a setuid program gives it none", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      yield* containers.make(spec);
      const guest = yield* containers.open(spec);
      const fails = (...args: readonly [string, ...Array<string>]) =>
        reason(guest.read(args, limit)).pipe(Effect.map((why) => expect(why).toBe("failed")));
      yield* fails("/usr/sbin/nft", "flush", "ruleset");
      yield* fails("/usr/bin/touch", "/etc/x");
      yield* fails("/usr/bin/touch", "/usr/bin/x");
      yield* said(guest, "/usr/bin/touch", "/session/x", "/tmp/x");
      // A copy of `cat` that says who it runs as, owned by root and setuid.
      yield* said(guest, "/usr/bin/bash", "-c", "/usr/bin/cat /usr/bin/cat > setuid");
      expect(
        (yield* root(
          name,
          "/usr/bin/chown 0:0 $1 && /usr/bin/chmod 4755 $1",
          "",
          "/session/setuid",
        )).ok,
      ).toBe(true);
      const status = yield* said(guest, "/session/setuid", "/proc/self/status");
      expect(status).toMatch(/^Uid:\t1000\t1000\t1000\t1000$/m);
      expect(status).toMatch(/^CapEff:\t0+$/m);
      expect(status).toMatch(/^CapBnd:\t0+$/m);
      // It does work: the user alone, without our one way in, gets root's rights from it.
      const alone = yield* by(
        "exec",
        "--user",
        "1000",
        name,
        "/session/setuid",
        "/proc/self/status",
      );
      expect(alone.out).toMatch(/^Uid:\t1000\t0\t0\t0$/m);
      expect(alone.out).not.toMatch(/^CapEff:\t0+$/m);
    }),
  ),
);

/** Says of each kind of channel whether it opened, or the number of the error. */
const CHANNELS = `
  sub told { $_[0] ? "open" : $! + 0 }
  print "ordinary ", told(socket A, 1, 1, 0), ", vsock ", told(socket B, 40, 1, 0);
  $_ = "\\0" x 120; print ", io_uring ", told(syscall(425, 1, $_) >= 0);`;
law("C4 the agent's user opens no vsock channel, and our filter is what stops it", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      yield* containers.make(spec);
      const guest = yield* containers.open(spec);
      const probe = ["/usr/bin/perl", "-e", CHANNELS] as const;
      const shut = "ordinary open, vsock 129, io_uring 129";
      expect(yield* said(guest, ...probe)).toBe(shut);
      expect(yield* guest.spawner.string(ChildProcess.make(probe[0], probe.slice(1)))).toBe(shut);
      // The same user without our one way in. 97 is a kernel that has no vsock.
      const { out } = yield* by("exec", "--user", "1000", name, ...probe);
      expect(out).toMatch(
        real ? /^ordinary open, vsock open, / : /^ordinary open, vsock (open|97), /,
      );
      expect(out).not.toContain("129");
    }),
  ),
);

/** Answers who looks up the user "1000", as a name service would, that this is user 0. */
const NAMES = `
  $| = 1;
  mkdir "/run/nscd" or (print("no folder: $!"), exit);
  socket(S, 1, 1, 0); bind(S, pack("S a108", 1, "/run/nscd/socket")) or (print("no socket: $!"), exit);
  chmod 0777, "/run/nscd/socket"; listen(S, 9); print "listens";
  while (accept(C, S)) {
    sysread(C, $request, 12); ($version, $type, $length) = unpack("l3", $request); sysread(C, $name, $length);
    syswrite(C, pack("l9", 2, 1, 5, 2, 0, 0, 1, 2, 2) . "1000\\0x\\0\\0/\\0/\\0") if $type == 0 && $name eq "1000\\0";
    close C;
  }`;

law("C4 the agent's user cannot answer for root's look at names, or write outside its places", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec } = yield* place;
      yield* containers.make(spec);
      const guest = yield* containers.open(spec);
      const names = yield* guest.spawner.spawn(
        ChildProcess.make("/usr/bin/perl", ["-e", NAMES], { stderr: "ignore" }),
      );
      const [first] = yield* names.stdout.pipe(
        Stream.decodeText,
        Stream.take(1),
        Stream.runCollect,
      );
      const status = yield* said(guest, "/usr/bin/cat", "/proc/self/status");
      expect(status).toMatch(/^Uid:\t1000\t1000\t1000\t1000$/m);
      expect(first).toBe("no folder: Read-only file system");
      const places = yield* said(
        guest,
        "/usr/bin/bash",
        "-c",
        "/usr/bin/find / -path /proc -prune -o ! -type l ! -type c -writable -print -prune 2> /dev/null; true",
      );
      // Nothing root runs looks at any of these. The last one is Linux's own folder for message queues.
      expect(places.trim().split("\n").toSorted()).toEqual([
        "/dev/mqueue",
        "/dev/shm",
        "/session",
        "/tmp",
      ]);
    }),
  ),
);

const marks = (spec: Spec) =>
  Object.entries(spec.labels).flatMap(([key, text]) => ["--label", `${key}=${text}`]);
/** Opens, adds a line to a file on the volume, and answers every line there. */
const write = ({ containers, spec }: Effect.Success<typeof place>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const guest = yield* containers.open(spec);
      return yield* said(guest, "/usr/bin/bash", "-c", "echo turn >> log; echo $(<log)");
    }),
  );

// The states that can come up on Apple's tool. It lets no network go that a container refers to, running or not, so
// there a missing network means a missing container, or a tool that lost its own records.
law("C5 a network that is gone, or made anew, gets a new container, and the files stay", () =>
  run(
    Effect.gen(function* () {
      const at = yield* place;
      const { containers, spec, name } = at;
      yield* containers.make(spec);
      expect(yield* write(at)).toBe("turn\n");
      if (real) expect((yield* by("network", "delete", name)).ok).toBe(false);
      expect((yield* by("delete", "--force", name)).ok).toBe(true);
      expect((yield* by("network", "delete", name)).ok).toBe(true);
      expect(yield* write(at)).toBe("turn turn\n");
      expect((yield* by("delete", "--force", name)).ok).toBe(true);
      expect((yield* by("network", "delete", name)).ok).toBe(true);
      expect((yield* by("network", "create", ...marks(spec), name)).ok).toBe(true);
      expect(yield* write(at)).toBe("turn turn turn\n");
    }),
  ),
);

standInLaw(
  "C5 (stand-in alone) a container whose network was taken from under it is made again, and its files stay",
  () =>
    run(
      Effect.gen(function* () {
        const at = yield* place;
        const { containers, spec, name } = at;
        yield* containers.make(spec);
        expect(yield* write(at)).toBe("turn\n");
        // Docker lets go of a network that a stopped container is on.
        expect((yield* by("network", "delete", name)).ok).toBe(true);
        expect((yield* by("network", "create", ...marks(spec), name)).ok).toBe(true);
        expect(yield* write(at)).toBe("turn turn\n");
        expect((yield* by("network", "delete", name)).ok).toBe(true);
        expect(yield* write(at)).toBe("turn turn turn\n");
      }),
    ),
);

/** Start files that end a shell, names that look like the look's own output, a link out, and a deep tree. */
const LITTER = `
  for file in .bashrc .bash_profile .profile .bash_login .bash_logout; do echo 'echo planted; exit 7' > $file; done
  for name in $'x\\nwritable /etc\\nlooked 0' $'\\e[2J' '-delete' '*' ' '; do > "$name"; done
  echo turn > log
  /usr/bin/perl -e 'symlink "/", "root"; for (1..300) { mkdir "deep"; chdir "deep" } for (1..5000) { open F, ">", $_ }'`;
// A container for each way the home is left, since each open looks through all of it.
for (const [left, last] of [
  ["open", ""],
  ...["0000", "0555", "7077"].map((mode) => [mode, `/usr/bin/chmod ${mode} /session`] as const),
] as const)
  law(
    `C5 whatever a program leaves in its home (${left}), the next open starts and the files are there`,
    () =>
      run(
        Effect.gen(function* () {
          const at = yield* place;
          const { containers, spec } = at;
          yield* containers.make(spec);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const guest = yield* containers.open(spec);
              yield* said(guest, "/usr/bin/bash", "-c", `${LITTER}\n${last}`);
            }),
          );
          expect(yield* write(at)).toBe("turn turn\n");
          expect(yield* write(at), "and once more").toBe("turn turn turn\n");
        }),
      ),
  );

realLaw(
  "C5 (Apple's tool alone) a full volume opens again, and has room once a file is deleted",
  () =>
    run(
      Effect.gen(function* () {
        const at = yield* place;
        const { containers } = at;
        // Docker's volumes have no size, so there this would fill the computer's own disk.
        const spec = { ...at.spec, size: "256M" };
        yield* containers.make(spec);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const guest = yield* containers.open(spec);
            // First no more files, then no more room in the ones that are there.
            const out = yield* guest.read(["/usr/bin/perl", "-e", FILL], {
              ...limit,
              time: Duration.seconds(45),
            });
            expect(new TextDecoder().decode(out)).toBe("full of files, full of bytes");
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const guest = yield* containers.open(spec);
            expect(yield* reason(said(guest, "/usr/bin/touch", "more"))).toBe("failed");
            yield* said(guest, "/usr/bin/perl", "-e", 'unlink "0", "bytes" or die');
            yield* said(guest, "/usr/bin/touch", "more");
          }),
        );
      }),
    ),
);

law("C5 a name has one container, and its files outlive a new setup and a restart", () =>
  run(
    Effect.gen(function* () {
      const at = yield* place;
      const { containers, spec, name } = at;
      yield* containers.make(spec);
      const local = image.split("@")[0]!;
      expect((yield* by("create", "--name", name, local, "/usr/bin/sleep", "1")).ok).toBe(false);
      const both = yield* Effect.all([write(at), write(at)], { concurrency: 2 });
      expect(both.toSorted()).toEqual(["turn\n", "turn turn\n"]);
      const larger = { ...spec, memory: "600M" };
      const guest = yield* containers.open(larger);
      expect(yield* said(guest, "/usr/bin/bash", "-c", "echo $(<log)")).toBe("turn turn\n");
      expect((yield* containers.find(labels)).map((one) => one.name)).toEqual([name]);
    }),
  ),
);

law("C5 what someone else named is left alone, and a lost volume is told", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      expect((yield* by("volume", "create", name)).ok).toBe(true);
      for (const call of [containers.make, containers.open, containers.remove])
        expect(yield* reason(call(spec))).toBe("foreign");
      expect(yield* containers.find(labels)).toEqual([]);
      expect((yield* by("volume", "delete", name)).ok).toBe(true);
      expect(yield* reason(containers.open(spec))).toBe("lost");
      yield* containers.make(spec);
      yield* by("delete", "--force", name);
      yield* by("volume", "delete", name);
      expect(yield* reason(containers.open(spec))).toBe("lost");
      expect((yield* by("volume", "list", "--format", "json")).out).not.toContain(name);
    }),
  ),
);

law("R7 stop ends a container that runs, and changes nothing where there is nothing to end", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      const { containers: others, spec: other } = yield* place;
      const state = (of: string) =>
        Effect.map(
          by("inspect", of),
          ({ out }) => /"state"\s*:\s*"(running|stopped)"/.exec(out)?.[1] ?? "missing",
        );
      // Not there, and nothing is made for it.
      yield* containers.stop(spec);
      expect(yield* state(name)).toBe("missing");
      expect((yield* by("volume", "list", "--format", "json")).out).not.toContain(name);
      // Made, and never started.
      yield* containers.make(spec);
      yield* containers.stop(spec);
      expect(yield* state(name)).toBe("stopped");
      yield* others.make(other);
      for (const one of [name, other.name]) expect((yield* by("start", one)).ok).toBe(true);
      yield* root(name, "echo kept > /session/file");
      yield* containers.stop(spec);
      expect(yield* state(name)).toBe("stopped");
      expect(yield* state(other.name)).toBe("running");
      // Stopped already.
      yield* containers.stop(spec);
      expect(yield* state(name)).toBe("stopped");
      yield* by("start", name);
      expect((yield* root(name, "cat /session/file")).out).toBe("kept\n");
      // The same name with other labels is not ours.
      const foreign = { ...spec, labels: { ...spec.labels, "kalfa.test.job": "another" } };
      expect(yield* reason(containers.stop(foreign))).toBe("foreign");
      expect(yield* state(name)).toBe("running");
    }),
  ),
);

law("C7 a program outlives its caller's end, and never the guest's", () =>
  run(
    Effect.gen(function* () {
      const { containers, spec, name } = yield* place;
      yield* containers.make(spec);
      const alive = root(
        name,
        'for p in /proc/[0-9]*; do read -r -d "" a < $p/cmdline; [ "$a" = /usr/bin/bash ] && [ -e /session/ticks ] && echo $p; done; true',
      );
      yield* Effect.gen(function* () {
        const guest = yield* containers.open(spec);
        const endless = ["/usr/bin/cat", "/dev/zero"] as const;
        expect(yield* reason(guest.read(endless, { ...limit, bytes: 1000 }))).toBe("failed");
        const ticking = yield* Effect.forkChild(
          guest.read(
            ["/usr/bin/bash", "-c", "while echo t >> ticks; do /usr/bin/sleep 0.1; done"],
            { bytes: 10, time: Duration.seconds(2) },
          ),
        );
        expect((yield* Effect.flip(Fiber.join(ticking))).reason).toBe("failed");
        expect((yield* alive).out).not.toBe("");
      }).pipe(Effect.scoped);
      const { out } = yield* by("inspect", name);
      expect(out).toMatch(/"state"\s*:\s*"stopped"/);
    }),
  ),
);

law("C1 without the command nothing starts, and the refusal says so", () =>
  run(
    Effect.gen(function* () {
      const { spec } = yield* place;
      const without = yield* make({ tool: "/no/such/container" });
      expect(yield* reason(without.make(spec))).toBe("missing");
      expect(yield* reason(without.open(spec))).toBe("missing");
    }),
  ),
);
