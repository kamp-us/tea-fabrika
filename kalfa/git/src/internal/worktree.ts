// The four fixed scripts that `Worktree` runs where a repository or a worktree is, and the command that runs one, all internal to the package. They need `env`, `sh`, git and the
// small programs a slim image has, and no word that only bash knows. Every value comes in as an argument, and nothing they say on stderr is kept.
import type { NonEmptyReadonlyArray } from "effect/Array";

import { PINNED } from "./command.ts";

// Takes the attributes from the empty tree, by an option and not by `GIT_ATTR_SOURCE` alone: a git too old for it (before 2.41) refuses the option, so a script
// ends there and never goes on without it.
const ATTRIBUTES = `--attr-source=${PINNED.GIT_ATTR_SOURCE}`;

// What each script starts with. `g` runs git on the repository `D`. `-c` beats what a repository's config says. A script gets the pin of the attributes unless it
// says otherwise, so one that is new or changed cannot forget it. The folder a script is started in may be closed to its account, and `find` fails there.
const start = (attributes: string = ATTRIBUTES) => String.raw`
set -u
umask 077
exec 2>/dev/null
cd /
g() {
  git --no-replace-objects ${attributes} --git-dir="$D" \
    -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.untrackedCache=false \
    -c core.autocrlf=false -c core.fileMode=true -c core.symlinks=true \
    -c core.attributesFile=/dev/null -c core.excludesFile=/dev/null -c core.commitGraph=false \
    -c gc.auto=0 -c maintenance.auto=false -c commit.gpgSign=false \
    -c user.name=kalfa -c user.email=kalfa@localhost "$@"
}
folder() { [ -d "$1" ] && [ ! -L "$1" ]; }
file() { [ -f "$1" ] && [ ! -L "$1" ]; }
`;

/**
 * Prints one commit and its files as a pack, without its parents. Arguments: the repository, the commit. It reads and writes no file of a worktree, so it needs no pin of the attributes and runs on git 2.38.
 */
export const SEED = String.raw`${start("")}
D=$1
# In a repository that is not bare, a git before 2.41 looks for the attributes of the commit's paths from the folder it stands in.
cd -- "$D" || exit 1
printf '%s\n' "--shallow $2" "$2" | g pack-objects --revs --stdout --quiet
`;

/**
 * Fills a prepared worktree with the pack on stdin. Arguments: the folder, the commit. It keeps the folder, its `.git` and the `objects` in it, and
 * removes all else first, so what a stopped run left is gone.
 */
export const OPEN = String.raw`${start()}
D=$1/.git
folder "$1" && folder "$D" && folder "$D/objects" || exit 1
find "$1" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} + &&
  find "$D" -mindepth 1 -maxdepth 1 ! -name objects -exec rm -rf {} + &&
  find "$D/objects" -mindepth 1 -maxdepth 1 -exec rm -rf {} + &&
  cd -- "$1" &&
  g init --quiet --template= --object-format=sha1 --initial-branch=work >/dev/null &&
  printf '%s\n' "$2" >"$D/shallow" &&
  g index-pack --stdin >/dev/null &&
  g update-ref refs/heads/work "$2" &&
  g reset --hard --quiet
`;

/**
 * Prints a bundle of the worktree's commits, with one commit more for what its index holds and one for what its files hold, or one line of `stopped`. Arguments: the folder, a folder for scratch files, the parent, the most bytes of the bundle.
 *
 * **Details**
 *
 * No git call here enters a repository of the worktree. `add` starts a second git in a submodule's folder, and waits on a pipe where an ignore file should be, so three things stop the take before it: such a pipe, anything in the folder of a submodule, and anything named `.git` below the top that is not in an ignored folder. No git call names the worktree's own `.git` as its repository: each runs on a new one in the scratch folder, which borrows the worktree's objects. Of the `.git` it reads `HEAD` and the ref `work` as text, a copy of `index`, and `objects`, once each is a plain file or folder. The files are read against the last commit's own list and never the agent's index, whose flags could hide a change. What `add` cannot read whole it says on stderr and goes on, so a word there stops the take. The agent's index is written out as a list and read back, so a tree id it keeps for a folder is never believed. A list that does not come back the same, or with another number of entries than the agent's index says it has, stops the take. Any program that fails stops it too, also by a full disk, so no step stands in a pipe, where the shell would not see it fail. The scratch folder is named by the script's own process id: one of that name that is there already was left by a script that was killed.
 */
export const TAKE = String.raw`${start()}
stop() {
  printf 'kalfa: %s\n' "$1"
  exit 0
}
# Writes the first bytes of a file, however large it is, to text.
start() { dd bs="$2" count=1 <"$1" >"$T/bytes" && tr '\000' '?' <"$T/bytes" >"$T/text"; }
# Writes how many entries an index says it has: the third 4 bytes of its header.
count() { dd bs=4 skip=2 count=1 <"$1" >"$2"; }
# Names that end with NUL as lines. A line break in a name becomes the byte 1, which no list may hold.
X=$(printf '\001')
lines() { tr '\n\000' '\001\n'; }
# Writes the paths of the worktree that fit to a list. It looks into no closed folder, where find would fail: that one is in closed itself.
seek() {
  list=$1
  shift
  find . -path ./.git -prune -o \( "$@" \) -print0 \( ! -type d -o -perm -500 -o -prune \) \
    -o -type d ! -perm -500 -prune >"$T/paths" &&
    lines <"$T/paths" >"$list"
}
# Writes to hidden those paths of a list that the ignore rules leave out and the last commit does not hold. This reads ignore files and no folder.
# Git looks for a path in the last commit as if it were a pattern. That may only refuse more in inside, so rules is asked with --no-index, its tracked names taken out before.
# With no file in the last commit git would take the top folder for an ignored one, so no list may hold it. Git ends with 1 when it has nothing to say.
hidden() {
  sed "/$X/d;/^[.]\$/d" <"$1" >"$T/fit" && cmp -s "$1" "$T/fit" &&
    tr '\n' '\000' <"$1" >"$T/asked" || return 1
  g --work-tree="$W" check-ignore ${"${2-}"} -z --stdin <"$T/asked" >"$T/ignored"
  case $? in
    0) ;;
    1) [ ! -s "$T/ignored" ] || return 1 ;;
    *) return 1 ;;
  esac
  lines <"$T/ignored" >"$T/hidden"
}
G=$1/.git
S=$(cd -- "$2" && pwd -P) || exit 1
W=$(cd -- "$1" && pwd -P) || stop worktree
case $S/ in "$W"/*) exit 1 ;; esac
T=$S/kalfa-take-$$
trap 'cd /; rm -rf -- "$T"' EXIT
trap 'exit 1' HUP INT PIPE TERM
rm -rf -- "$T" && mkdir -- "$T" || exit 1
# sort puts a long list there.
export TMPDIR="$T"

for d in "$1" "$G" "$G/objects" "$G/refs" "$G/refs/heads"; do
  folder "$d" || stop worktree
done
file "$G/HEAD" && file "$G/index" || stop worktree
find "$G/objects" ! -type d ! -type f -o -iname '*alternates' >"$T/odd" && [ ! -s "$T/odd" ] || stop worktree
start "$G/HEAD" 64 && [ "$(cat "$T/text")" = 'ref: refs/heads/work' ] || stop worktree
if [ -e "$G/refs/heads/work" ] || [ -L "$G/refs/heads/work" ]; then
  file "$G/refs/heads/work" && start "$G/refs/heads/work" 64 && H=$(cat "$T/text") || stop worktree
else
  file "$G/packed-refs" && start "$G/packed-refs" 1048576 &&
    H=$(sed -n 's/^\([0-9a-f]\{40\}\) refs\/heads\/work$/\1/p' <"$T/text") || stop worktree
fi
case $H in *[!0-9a-f]*) stop worktree ;; esac
[ "${"$"}{#H}" -eq 40 ] || stop worktree

D=$T/git
g init --quiet --bare --template= --object-format=sha1 --initial-branch=work >/dev/null || exit 1
printf '%s\n' "$W/.git/objects" >"$D/objects/info/alternates" || exit 1

cp -- "$G/index" "$T/theirs" || stop worktree
export GIT_INDEX_FILE="$T/theirs"
# What git leaves out of this list it says on stderr alone.
said=$(g ls-files --stage -z 2>&1 >"$T/staged") && [ -z "$said" ] || stop worktree
export GIT_INDEX_FILE="$T/staged-index"
g read-tree --empty && g update-index -z --index-info <"$T/staged" && I=$(g write-tree) || stop worktree
# Git skips an entry it does not allow and still ends well, so the numbers of entries and the two lists are compared.
count "$T/theirs" "$T/count" && count "$T/staged-index" "$T/recount" && cmp -s "$T/count" "$T/recount" &&
  g ls-files --stage -z >"$T/restaged" && cmp -s "$T/staged" "$T/restaged" || stop worktree

cd -- "$W" || stop worktree
seek "$T/odd" ! -type f ! -type d ! -type l \( -iname .gitignore -o -iname .gitattributes -o -iname .gitmodules \) &&
  [ ! -s "$T/odd" ] || stop worktree
export GIT_INDEX_FILE="$T/files-index"
g read-tree "$H" && g ls-tree -r -z "$H" >"$T/tree" && lines <"$T/tree" >"$T/entries" &&
  sed -n 's/^160000 commit [0-9a-f]\{40\}.//p' <"$T/entries" >"$T/modules" || stop worktree
while IFS= read -r p; do
  case $p in *"$X"*) stop worktree ;; esac
  if folder "./$p"; then
    # Without the dot the shell would drop a name that is only line breaks.
    [ "$(ls -A "./$p" && echo .)" = . ] || stop worktree
  fi
done <"$T/modules"

sed 's|^[0-9]* [a-z]* [0-9a-f]*.|./|' <"$T/entries" >"$T/names" && sort <"$T/names" >"$T/tracked" &&
  seek "$T/found" -iname .gitignore && sort <"$T/found" >"$T/sorted" &&
  comm -23 "$T/sorted" "$T/tracked" >"$T/rules" && hidden "$T/rules" --no-index || stop worktree
seek "$T/nested" -iname .git && seek "$T/closed" -type d ! -perm -500 &&
  sed 's|/[^/]*$||' "$T/hidden" "$T/nested" >"$T/parents" &&
  cat "$T/parents" "$T/closed" >"$T/inside" &&
  hidden "$T/inside" && cmp -s "$T/inside" "$T/hidden" || stop worktree

said=$(g --work-tree="$W" add -A --no-warn-embedded-repo -- . 2>&1) && [ -z "$said" ] || stop worktree
F=$(g write-tree) || stop worktree

C=$(g commit-tree "$I" -p "$H" -m index) &&
  C=$(g commit-tree "$F" -p "$C" -m files) &&
  g update-ref refs/heads/work "$C" &&
  g bundle create --quiet --version=2 "$T/bundle" "$3..refs/heads/work" || stop worktree
B=$(wc -c <"$T/bundle") || stop worktree
[ "$B" -le "$4" ] || stop size
cat -- "$T/bundle"
`;

/**
 * Prints one line of `strayed`, or the first one of `stopped`: whether the repository of a worktree names work beside the branch `work`. Argument: the folder.
 *
 * **Details**
 *
 * It runs no git and reads the refs as files, loose and packed, so it needs no pin of the attributes. Anything in `worktrees` or in `modules`, where git keeps the repositories of submodules, counts by being there. The agent wrote each name and each ref, so none is printed, and nothing is concluded from the commit a ref names. A place that git would follow to other refs, and one that cannot be read whole, stops it. A name that ends with `.lock` is never a ref: a git that was killed leaves one.
 */
export const STRAYS = String.raw`${start("")}
say() {
  printf 'kalfa: %s\n' "$1"
  exit 0
}
there() { [ -e "$1" ] || [ -L "$1" ]; }

folder "$1" && folder "$1/.git" && cd -- "$1/.git" && folder refs && folder refs/heads || say worktree
set -- refs
for d in worktrees modules; do
  if there "$d"; then
    folder "$d" || say worktree
    set -- "$@" "$d"
  fi
done
# Root may read a closed folder and no other account may, so its mode is asked for and not left to a failure.
shut=$(find "$@" -type d ! -perm -500) && [ -z "$shut" ] || say worktree

# The loose refs first and the packed ones after, as git reads them. To pack a ref git writes it into packed-refs and only then removes the loose one, so one that
# is packed meanwhile is in at least one of the two. The other way round it could be in neither.
found=$(find "$@" \( -path 'worktrees/*' -o -path 'modules/*' -o ! -type d ! -name '*.lock' ! \( -path refs/heads/work -type f \) \)) || say worktree
if there packed-refs; then
  file packed-refs || say worktree
  # The number of the first line that is not the header, not the commit a tag leads to and not the ref work.
  line=$(sed -n -e '1{/^#/d;}' -e '/^\^/d' -e '/^[0-9a-f]\{40\} refs\/heads\/work$/d' -e '=' -e q packed-refs) || say worktree
  found=$found$line
fi
# After the refs are read: a git that moves them all to another store leaves none here.
if there commondir || there reftable; then say worktree; fi
[ -z "$found" ] || say strays
say none
`;

/** Why a take stopped, each by the exact line it prints in place of a bundle. No bundle starts like one. */
export const stopped = { worktree: "kalfa: worktree\n", size: "kalfa: size\n" } as const;

/** What `STRAYS` found, each by the exact line it prints. */
export const strayed = { none: "kalfa: none\n", some: "kalfa: strays\n" } as const;

/** Where the scripts look for programs. A Mac's own git can be old, so the folder of Homebrew comes first. */
export const PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

/**
 * The command that runs a script with these arguments, and with `PATH` and the pinned set as its whole environment. None of it is a secret.
 */
export const command = (
  script: string,
  ...args: ReadonlyArray<string>
): NonEmptyReadonlyArray<string> => [
  "/usr/bin/env",
  "-i",
  `PATH=${PATH}`,
  ...Object.entries(PINNED).map(([name, value]) => `${name}=${value}`),
  "/bin/sh",
  "-c",
  script,
  "kalfa-git",
  ...args,
];
