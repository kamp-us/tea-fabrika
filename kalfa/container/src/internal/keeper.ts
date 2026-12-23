/**
 * The keeper: a small root program inside a kept container that starts one job, outlives the `exec` that began it, and
 * holds the job's result where the agent's user cannot reach. Root has no right there to signal that user's programs or
 * to pass over the mode of a file. The programs are Perl, which the image has.
 */
import { Duration, Effect } from "effect";

import {
  type Found,
  HOME,
  JobState,
  type Kept,
  MOST,
  Refused,
  type Spec,
  Start,
} from "../values.ts";
import { asAgent, asRoot, gone, limited, TOLD } from "./guest.ts";
import type { Run } from "./tool.ts";

/** Where a job's programs put what they need for a while. `/tmp` is in memory and small. */
export const TEMPORARY = `${HOME}/.tmp`;

/**
 * A job's one file, in a folder only root may open, named for the start. `HEAD` bytes tell how the job ended, as `wait`
 * gives it, and how much it printed. Until then they are 0. A ring with the end of the output follows.
 *
 * The keeper holds a lock on the file for life. So a held lock is a running job. A free one with a head is an ended job,
 * and a free one without is a keeper that died. The head is written before the lock goes, so a look that finds it free
 * never misses the head.
 */
const COMMON = `
  use strict; use Config; use Fcntl qw(:DEFAULT :flock); use POSIX ();
  my $HEAD = 64; my $start = shift; my $place = "/tmp/$start";
  sub now { (POSIX::times())[0] / POSIX::sysconf(POSIX::_SC_CLK_TCK()) }`;

/**
 * Begins the job. All room the result needs is taken first, and then one rename puts the folder in its place, which only
 * the first of many can do. What is done after that never needs more room. The keeper has left the `exec` by then, so
 * from the moment there is anything to see, nothing the tool ends can take the keeper with it.
 */
const KEEPER = `${COMMON}
  my ($most, $wait, @job) = @ARGV;
  pipe my $hears, my $tells or die "no pipe: $!\\n";
  defined(my $keeper = fork) or die "no process: $!\\n";
  if ($keeper) { close $tells; print <$hears>; exit }

  # Out of the \`exec\`'s process group too, which the tool may end as a whole.
  POSIX::setsid(); my $usual = umask 077;
  open STDIN, "<", "/dev/null"; open STDOUT, ">", "/dev/null"; open STDERR, ">", "/dev/null";
  # Set once this keeper made it. A job may have put a link to its result there, and cleaning up would go through that.
  my $mine;
  sub fails {
    my $why = "$_[0]: $!\\n"; if (defined $mine) { unlink "$mine/job"; rmdir $mine }
    syswrite $tells, $why; exit 1 }
  mkdir "$place.$$" or fails "no folder"; $mine = "$place.$$";
  sysopen my $file, "$mine/job", O_RDWR | O_CREAT | O_EXCL or fails "no file";
  flock $file, LOCK_EX | LOCK_NB or fails "no lock";
  for (my $room = $HEAD + $most; $room > 0;) {
    $room -= syswrite($file, "\\0" x ($room < 65536 ? $room : 65536)) || fails "no room for the result" }
  pipe my $out, my $in or fails "no pipe";
  # So that the job can open /dev/stderr and /dev/stdout, which are this pipe. It may write there and not read, since a
  # program that reads the output away could leave the keeper waiting for it.
  chmod 0622, $in or fails "no output";
  rename $mine, $place or fails "a job was started before, or something is in its place";
  # Whoever asked may be gone. The keeper has the other end too, so that telling them never ends it.
  syswrite $tells, "started\\n"; close $tells; close $hears;

  defined(my $job = fork) or exit 1;
  if (!$job) {
    # When memory runs out, Linux ends the job and not its keeper.
    if (open my $score, ">", "/proc/self/oom_score_adj") { syswrite $score, "1000" }
    open STDOUT, ">&", $in; open STDERR, ">&", $in; umask $usual;
    exec { $job[0] } @job; POSIX::_exit(127) }
  close $in;

  # A child may hold the output open after the job. It is read for \`wait\` more, and always what the job itself left.
  my ($total, $left, $ended, $until) = (0, 65536);
  vec(my $bits = "", fileno $out, 1) = 1;
  while (1) {
    if (!defined $ended && waitpid($job, POSIX::WNOHANG()) == $job) { $ended = $?; $until = now() + $wait }
    my $late = defined $ended && now() >= $until;
    last if $late && $left <= 0;
    if (select(my $ready = $bits, undef, undef, $late ? 0 : 0.1) < 1) { last if $late; next }
    my $read = sysread $out, my $bytes, 65536;
    next if !defined $read;
    last if !$read;
    $left -= $read if defined $ended;
    if ($read > $most) { $total += $read - $most; $bytes = substr $bytes, -$most }
    while (length $bytes) {
      my $at = $total % $most; sysseek $file, $HEAD + $at, 0;
      my $wrote = syswrite($file, $bytes, $most - $at) || exit 1;
      $total += $wrote; substr($bytes, 0, $wrote) = "" } }
  if (!defined $ended) { waitpid $job, 0; $ended = $? }
  sysseek $file, 0, 0; syswrite $file, sprintf "%-*s\\n", $HEAD - 1, "$ended $total"`;

/**
 * Finds the file of this start's job, or tells why there is none. `nft` that fails is no answer, while a list without
 * our table is one. A folder in the job's place that is not root's was put there by a program, and says nothing.
 */
const FIND = `${COMMON}
  sub told { print "$_[0]\\n"; close STDOUT or exit 3; exit 0 }
  my $tables = \`/usr/sbin/nft list tables inet\`; exit 4 if $?;
  $tables =~ /^table inet \\Q$start\\E$/m or told "gone";
  my @found = lstat $place;
  exit 5 if !@found && $! != POSIX::ENOENT();
  told "idle" if !@found || $found[4] != 0;
  sysopen my $file, "$place/job", O_RDONLY or exit 6;
  sub ended { flock($file, LOCK_SH | LOCK_NB) || ($! == POSIX::EWOULDBLOCK() ? 0 : exit 7) }`;

const LOOK = `${FIND}
  told "running" if !ended();
  my $size = (-s $file) - $HEAD; binmode STDOUT;
  sysread($file, my $head, $HEAD) == $HEAD or exit 8;
  my ($status, $total) = $head =~ /^(\\d+) (\\d+) *\\n$/ or told "gone";
  my $signal = $status & 127; my $kept = $total < $size ? $total : $size;
  print $signal ? "signaled SIG" . (split " ", $Config{sig_name})[$signal] : "exited " . ($status >> 8), " $kept\\n";
  my $from = $total > $size ? $total % $size : 0;
  for ([$from, $kept - $from], [0, $from]) {
    my ($at, $length) = @$_; sysseek $file, $HEAD + $at, 0;
    while ($length > 0) {
      my $read = sysread($file, my $bytes, $length < 65536 ? $length : 65536) || exit 9;
      print $bytes; $length -= $read } }
  close STDOUT or exit 3`;

/**
 * Root may not signal the job, so for one call this program takes the job's user, who then signals everything of its own
 * and never the keeper. It keeps another real user id, which nobody else has: so no signal of the job's user, and none
 * of a second stop, reaches it. A program the job's user runs would do too, but the job can freeze that.
 */
const STOP = `${FIND}
  my ($wait) = @ARGV;
  sub ends { my $until = now() + $_[0]; until (ended()) { return 0 if now() >= $until; select undef, undef, undef, 0.05 } 1 }
  sub signal {
    ($<, $>) = (65536 + $$, 1000); exit 10 if !$< || $> != 1000;
    kill $_[0], -1; ($<, $>) = (0, 0) }
  told "ended" if ended();
  signal "TERM";
  # Again and again, since a job that just started is root's for a moment, until \`setpriv\` ran.
  if (!ends($wait)) { for (1 .. 50) { signal "KILL"; last if ends(0.1) } }
  told ended() ? "ended" : "running"`;

/**
 * Tries the limit on processes on a program that does nothing, and only then starts the keeper. Once there is a keeper,
 * a limit that the machine does not allow would look like the job's own end.
 */
const TRIED = '"$0" "$1" /usr/bin/true || exit; shift; exec "$@"';

const perl = (script: string, start: Start, ...args: ReadonlyArray<string>) => [
  "/usr/bin/perl",
  "-e",
  script,
  start,
  ...args,
];
const no = (detail: string) => new Refused({ reason: "failed", detail });

/** What `LOOK` printed, all of it: a first line, and after an end just as many bytes of the log as that line says. */
const read = (out: Uint8Array): JobState | undefined => {
  const at = out.indexOf(10);
  const line = new TextDecoder().decode(out.subarray(0, at + 1));
  const log = out.subarray(at + 1);
  if (log.length === 0) {
    if (line === "idle\n") return JobState.cases.Idle.make({});
    if (line === "running\n") return JobState.cases.Running.make({});
    if (line === "gone\n") return JobState.cases.Gone.make({});
  }
  const [, code, signal, length] = /^(?:exited (\d+)|signaled (SIG\w+)) (\d+)\n$/.exec(line) ?? [];
  if (length === undefined || Number(length) !== log.length) return undefined;
  return JobState.cases.Ended.make({
    status: signal ? { _tag: "Signaled", signal } : { _tag: "Exited", code: Number(code) },
    log,
  });
};

/** The job of one start of the container with this name. `found` refuses a container that is not ours. */
export const kept = (
  {
    spec,
    start,
    run,
    time,
    stopWait,
  }: {
    readonly spec: Spec;
    readonly start: Start;
    readonly run: Run;
    readonly time: Duration.Duration;
    readonly stopWait: Duration.Duration;
  },
  found: Effect.Effect<Found | undefined, Refused>,
  state: Effect.Effect<string, Refused>,
): Kept => {
  const { name } = spec;
  /** What a program that looks for the job printed, or nothing where the container does not run. */
  const ask = Effect.fnUntraced(function* (
    limit: { readonly bytes: number; readonly time: Duration.Duration },
    script: string,
    ...args: ReadonlyArray<string>
  ) {
    if (!(yield* found)) return undefined;
    const now = yield* state;
    if (now === "stopped") return undefined;
    if (now !== "running") return yield* no(`the container is ${now}`);
    const { code, stdout } = yield* run(asRoot(name, perl(script, start, ...args)), { limit });
    if (code !== 0) return yield* no(`the look for the job ended with ${code}`);
    return stdout;
  });
  return {
    run: Effect.fn("container.kept.run")(function* ({ command, cwd, bytes, wait }) {
      if (!(yield* found)) return yield* no("no container has this name");
      const job = asAgent(spec, cwd, [`TMPDIR=${TEMPORARY}`, ...command]);
      const keeper = perl(KEEPER, start, String(bytes), String(Duration.toSeconds(wait)), ...job);
      const ended = yield* run(
        asRoot(name, [
          ...["/usr/bin/bash", "-c", TOLD, start],
          ...["/usr/bin/bash", "-c", TRIED, ...limited(spec)],
          ...keeper,
        ]),
      );
      if (gone(ended))
        return yield* new Refused({ reason: "rules", detail: "gone when the job was to start" });
      const said = new TextDecoder().decode(ended.stdout);
      if (ended.code !== 0 || said !== "started\n")
        return yield* no(`the keeper ended with ${ended.code}: ${said}${ended.stderr}`);
    }),
    look: Effect.gen(function* () {
      const out = yield* ask({ bytes: MOST + 100, time }, LOOK);
      return out
        ? (read(out) ?? (yield* no("the look for the job was not understood")))
        : JobState.cases.Gone.make({});
    }).pipe(Effect.withSpan("container.kept.look")),
    stop: Effect.gen(function* () {
      const out = yield* ask(
        { bytes: 100, time: Duration.sum(time, stopWait) },
        STOP,
        String(Duration.toSeconds(stopWait)),
      );
      if (out && !/^(?:idle|gone|ended)\n$/.test(new TextDecoder().decode(out)))
        return yield* no("the job was not stopped");
    }).pipe(Effect.withSpan("container.kept.stop")),
  };
};
