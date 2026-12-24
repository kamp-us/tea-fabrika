#!/bin/bash
# (needs BENCH set, see README.md)
# usage: make.sh <model> <task|base> <folder> [closed]. "closed" leaves the kernel and ./check out. Builds one subject's workspace. BENCH is the working area outside the repo.
set -e
here=$(cd "$(dirname "$0")" && pwd); lab=$(cd "$here/../.." && pwd)
BENCH=${BENCH:?set BENCH to a folder outside the repository}
model=$1; task=$2; to=$3; book=${4:-open}
src=$lab/contenders/$model; [ -d "$src" ] || src=$BENCH/src-$model
mkdir -p "$to"; cp "$src/README.md" "$to/" 2>/dev/null || cp "$here/tasks/no-readme.md" "$to/README.md"
for d in kernel kernel.ts kalfa journals.ts lib libs program programs state store-sql host; do [ -e "$src/$d" ] && cp -r "$src/$d" "$to/"; done
cp "$here/kit/$model/"*.ts "$here/kit/common/"* "$to/"
nm=$BENCH/node_modules; [ "$model" = today ] && nm=$BENCH/src-today/node_modules
ln -sfn "$nm" "$to/node_modules"
# `slip` runs over a Notes that takes its ids from the count of notes. slip.py makes it.
case $task in slip|slip-base) python3 "$here/slip.py" "$model" "$to";; esac
tail=tail; if [ "$book" = closed ]; then tail=tail-closed; elif [ "$task" = slip ]; then tail=tail-slip; fi
[[ "$task" = base || "$task" = slip-base ]] || cat "$here/tasks/head.md" "$here/tasks/$task.md" "$here/tasks/$tail.md" > "$to/TASK.md"
id=$(basename "$to")
if [ "$book" = closed ]; then
  for d in kernel kernel.ts kalfa journals.ts program state store-sql host; do [ ! -e "$to/$d" ] || rm -r "${to:?}/$d"; done
  rm "$to/tsconfig.json" "$to/try.ts"
  # For `today` the model is a package, so its package goes, and Effect stays.
  if [ "$model" = today ]; then rm "$to/node_modules"; mkdir "$to/node_modules"; ln -s "$BENCH/node_modules/effect" "$to/node_modules/effect"; fi
  exit 0
fi
cat > "$to/check" <<X
#!/bin/bash
# Checks the types of everything here, then runs try.ts.
cd "\$(dirname "\$0")"
n=\$(ls -d $BENCH/snap/$id/* 2>/dev/null | wc -l); s=$BENCH/snap/$id/\$((n+1)); mkdir -p "\$s"
tar cf - --exclude=node_modules . | tar xf - -C "\$s"
{
echo "== types"; node_modules/.bin/tsc --noEmit -p . > "\$s/tsc.txt" && echo "types ok"; head -c 7000 "\$s/tsc.txt"
echo "== try.ts"; timeout 60 node --no-warnings try.ts; echo "exit code \$?"
} 2>&1 | head -c 12000 | tee "\$s/OUTPUT.txt"
X
chmod +x "$to/check"
