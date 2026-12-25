#!/bin/sh
# Sets up a throwaway project for one person on one Mac: sh set-up.sh <installation> <new folder>
# It writes in the new folder alone, starts nothing that stays, and signs nobody in.
set -eu
umask 077
fail() { echo "$1" >&2; exit 1; }

[ $# -eq 2 ] || fail "Type: sh set-up.sh <folder of the built kalfa> <new folder for the project>"
[ -x "$1/kalfa" ] || fail "No kalfa in $1. Build it first, as the README says."
[ ! -e "$2" ] || fail "$2 is already there. Give a new folder."
command -v node >/dev/null || fail "Node 26 has to be on the PATH."
here=$(cd "$(dirname "$0")" && pwd -P)
kalfa=$(cd "$1" && pwd -P)
mkdir -p "$2"
root=$(cd "$2" && pwd -P)
# The project's computer, the person, and a second member, which every project needs today.
mkdir "$root/project" "$root/me" "$root/second"

# Runs one step in one of the three homes, and stops at the first one that is not saved.
step() {
  home=$root/$1; shift
  said=$(cd "$home" && env -i HOME="$home" PATH="$kalfa:$PATH" LANG=en_US.UTF-8 kalfa project "$@" 2>&1) || true
  case $said in *'"state":"saved"'*) echo "  done: project $1" ;; *) fail "This step was not saved: kalfa project $*
$said" ;; esac
}
give() { cp "$root/$1/$2" "$root/$3/$2"; }

name=$(/usr/sbin/scutil --get LocalHostName).local
# The network that this Mac uses now, also over a cable or a dock.
port_of_net=$(/sbin/route -n get default 2>/dev/null | sed -n 's/^ *interface: //p')
address=$(/usr/sbin/ipconfig getifaddr "${port_of_net:-en0}") || fail "This Mac has no network address. Join a network first."
port=$((42000 + $(od -An -N2 -tu2 /dev/urandom) % 4000))

echo "Making the project in $root"
step project init "$name" "$address" "$port"
give project project.json me; give project project.json second
step second candidate project.json; give second candidate.json me
step me invite project.json candidate.json; give me invitation.json project; give me invitation.json second
step second accept invitation.json; give second answer.json project; give second answer.json me
step me finish answer.json; give me members.json project

cp "$here/project.toml" "$root/project/kalfa.toml"
: > "$root/project/start.fab"
commit=$(git -C "$here" rev-parse HEAD)
step project configure start.fab kalfa.toml "$commit" "$(/usr/bin/shasum -a 256 "$root/project/kalfa.toml" | cut -d' ' -f1)"

# One word for each terminal tab. They all run the kalfa behind one link, so a new build takes one line.
ln -s "$kalfa" "$root/kalfa"
write() { printf '#!/bin/sh\ncd "%s" && export HOME="$PWD" PATH="%s:%s"\n%s\n' "$root/$2" "$root/kalfa" "$PATH" "$3" > "$root/$1"; chmod 700 "$root/$1"; }
write 1-project project '[ -e connection.json ] && exec kalfa project serve
exec kalfa project serve invitation.json answer.json members.json'
write 2-me me "[ -e connection.json ] || cp ../project/connection.json . || { echo 'Start 1-project first, and wait for ready.'; exit 1; }
exec kalfa up connection.json"
write 3-room me 'exec kalfa program fabsh --room /public/work'

cat <<T

Ready. Open three Terminal tabs and type one line in each, in this order. Wait for "ready" each time.

  $root/1-project
  $root/2-me
  $root/3-room

To stop, press Ctrl-D in the room, then type stop in the other two. The same three lines start it again.
T
