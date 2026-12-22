# Writes the filter that every program of the agent's user starts behind, for `setpriv --seccomp-filter`. Linux runs it
# before each system call. It is a list of steps, 8 bytes each, the same on arm64 and x86-64:
# https://docs.kernel.org/userspace-api/seccomp_filter.html
use strict;
use warnings;

# What the filter reads: the call's number, the processor mode it was made in, and the low half of its first argument.
my ($CALL, $MODE, $FIRST) = (0, 4, 16);
my ($X86_64, $ARM64) = (0xC000003E, 0xC00000B7);
my $VSOCK = 40;             # the kind of socket, AF_VSOCK
my $IO_URING_SETUP = 425;   # io_uring opens sockets of its own, past any check of `socket`
my $X32 = 0x40000000;       # a second set of numbers on x86-64, from here up

my $KILL = 0x80000000;
my $ALLOW = 0x7FFF0000;
my $REFUSE = 0x00050000 | 129;    # "Key was rejected by service": Linux never gives this for a socket, so it is ours

my @steps = (
  [read => $MODE],
  [if_equal => $X86_64, "x86-64"],
  [if_equal => $ARM64, "arm64"],
  [end => $KILL],

  "x86-64",
  [read => $CALL],
  [if_from => $X32, "kill"],
  [if_equal => 41, "socket"],
  [if_equal => $IO_URING_SETUP, "refuse"],
  [end => $ALLOW],

  "arm64",
  [read => $CALL],
  [if_equal => 198, "socket"],
  [if_equal => $IO_URING_SETUP, "refuse"],
  [end => $ALLOW],

  "socket",
  [read => $FIRST],
  [if_equal => $VSOCK, "refuse"],
  [end => $ALLOW],

  "refuse",
  [end => $REFUSE],

  "kill",
  [end => $KILL],
);

my %code = (read => 0x20, if_equal => 0x15, if_from => 0x35, end => 0x06);
my (%at, @list);
for (@steps) { ref ? push(@list, $_) : ($at{$_} = @list) }
binmode STDOUT;
for my $here (0 .. $#list) {
  my ($do, $value, $to) = @{ $list[$here] };
  # A jump counts the steps it skips. Without one, the next step runs.
  print pack "vCCV", $code{$do}, defined $to ? $at{$to} - $here - 1 : 0, 0, $value;
}
