#!/bin/bash
# usage: make.sh <arm> <task|base|slip-base> <folder> [open|closed]. Builds one subject's workspace. See README.md.
set -e
here=$(cd "$(dirname "$0")" && pwd); lab=$(cd "$here/../.." && pwd)
BENCH=${BENCH:?set BENCH}
model=$1; task=$2; to=${3:?folder}; book=${4:-open}; id=$(basename "$to")
kit=${model%%-*}; src=$BENCH/src-$kit
mkdir -p "$to"; case $model in *-bare) cp "$here/tasks/no-readme.md" "$to/README.md";; *) cp "$src/README.md" "$to/";; esac
for d in kalfa lib libs program programs state store-sql host; do [ ! -e "$src/$d" ] || cp -r "$src/$d" "$to/"; done
case $model in *-v2) python3 "$here/v2.py" "$to";; esac
cp "$here/kit/common/"* "$here/kit/$kit/"*.ts "$to/"
case $kit in construct|beside|owner) nm=$BENCH/nm-kalfa;; today) nm=$BENCH/src-today/node_modules;; *) nm=$BENCH/node_modules;; esac
ln -sfn "$nm" "$to/node_modules"
case $task in slip|slip-base) python3 "$here/slip.py" "$kit" "$to";; esac
case $task in setting-base|write-base) python3 "$here/extras.py" "$kit" "$to" "${task%-base}"; rm -f "${to:?}/.task";; esac
case $task in base|*-base) ;; *)
  python3 "$here/extras.py" "$kit" "$to" "$task"
  tail=tail; head=head
  if [ "$book" = closed ]; then tail=tail-closed; elif [ "$task" = slip ]; then tail=tail-slip; fi
  [ ! -e "$here/tasks/$tail-$task.md" ] || tail=$tail-$task
  case $task in broken-*) head=head-broken; tail=tail-broken;; terse-*) head=head-broken; tail=tail-terse;; esac
  text=$here/tasks/$task.md; [ ! -e "$to/.task" ] || text=$to/.task
  cat "$here/tasks/$head.md" "$text" "$here/tasks/$tail.md" "$here/tasks/rules.md" > "$to/TASK.md"; sed -i "s#{{folder}}#$to#g" "$to/TASK.md"; rm -f "${to:?}/.task";;
esac
# What the subject starts from, so that its first attempt can be told from the untouched folder.
case $task in base|*-base) ;; *) mkdir -p "$BENCH/start/$id"; cp -r "$to/programs" "$to/wiring.ts" "$BENCH/start/$id/";; esac
if [ "$book" = closed ]; then
  for d in kalfa program state store-sql host; do [ ! -e "$to/$d" ] || rm -r "${to:?}/$d"; done
  rm "${to:?}/tsconfig.json" "${to:?}/try.ts"
  # `library` is written from the README alone: the libraries' source goes too.
  [ "$task" != library ] || rm -r "${to:?}/lib"
  exit 0
fi
cat > "$to/check" <<Y
#!/bin/bash
# Checks the types of everything here, then runs try.ts.
cd "\$(dirname "\$0")"
n=\$(ls -d $BENCH/snap/$id/* 2>/dev/null | wc -l); s=$BENCH/snap/$id/\$((n+1)); mkdir -p "\$s"
tar cf - --exclude=node_modules . | tar xf - -C "\$s"
{
echo "== types"; node_modules/.bin/tsc --noEmit -p . > "\$s/tsc.txt" && echo "types ok"; head -c 7000 "\$s/tsc.txt"
echo "== try.ts"; timeout 60 node --no-warnings try.ts; echo "exit code \$?"
[ ! -e programs/Notes.test.ts ] || { echo "== programs/Notes.test.ts"; timeout 60 node --no-warnings programs/Notes.test.ts; echo "exit code \$?"; }
} 2>&1 | head -c 12000 | tee "\$s/OUTPUT.txt"
Y
chmod +x "$to/check"
