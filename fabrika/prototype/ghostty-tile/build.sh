#!/usr/bin/env bash
# Build libghostty-vt for the web from nothing: Zig, Ghostty's source, two builds.
# Run from anywhere: bash fabrika/prototype/ghostty-tile/build.sh
# Needs curl, tar, git, shasum. macOS arm64 only (that is the Zig tarball it fetches).
# It puts Zig in .zig-toolchain/ and the source in .ghostty-src/ at the repo root,
# and installs nothing else. Both folders are kept out of git by the local exclude file.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
zig_version=0.17.0 # minimum_zig_version in Ghostty's build.zig.zon at the tag
tag=vt-1.1.0
toolchain="$root/.zig-toolchain"
src="$root/.ghostty-src"
out="$here/wasm"
# Keep Zig's caches inside the toolchain folder, so nothing lands in the home folder.
export ZIG_GLOBAL_CACHE_DIR="$toolchain/cache"
export ZIG_LOCAL_CACHE_DIR="$toolchain/local-cache"

# 1. Zig, checked against ziglang.org's own index.
zig_dir="$toolchain/zig-aarch64-macos-$zig_version"
if [ ! -x "$zig_dir/zig" ]; then
  mkdir -p "$toolchain"
  want="$(curl -sSf https://ziglang.org/download/index.json |
    node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.parse(s)['$zig_version']['aarch64-macos'].shasum))")"
  tarball="zig-aarch64-macos-$zig_version.tar.xz"
  start=$(date +%s)
  curl -sSfL -o "$toolchain/$tarball" "https://ziglang.org/download/$zig_version/$tarball"
  echo "zig download: $(( $(date +%s) - start )) s, $(wc -c < "$toolchain/$tarball") bytes"
  got="$(shasum -a 256 "$toolchain/$tarball" | cut -d' ' -f1)"
  [ "$got" = "$want" ] || { echo "zig sha256 mismatch: $got vs $want"; exit 1; }
  tar -xf "$toolchain/$tarball" -C "$toolchain"
fi
"$zig_dir/zig" version

# 2. Ghostty's source at the tag.
if [ ! -d "$src/.git" ]; then
  git clone --depth 1 --branch "$tag" https://github.com/ghostty-org/ghostty "$src"
fi
echo "ghostty commit: $(git -C "$src" rev-parse HEAD)"

# 3. The builds. Upstream's own command, then the same with features trimmed.
# Upstream's release files also run Binaryen's wasm-opt -O3 over the result; this script does not.
build() { # name, extra flags...
  local name="$1"; shift
  local start=$(date +%s)
  (cd "$src" && rm -rf zig-out && "$zig_dir/zig" build -Demit-lib-vt -Dtarget=wasm32-freestanding -Doptimize=ReleaseSmall "$@")
  echo "build $name ($*): $(( $(date +%s) - start )) s"
  cp "$src/zig-out/bin/ghostty-vt.wasm" "$out/ghostty-vt-1.1.0-ours-$name.wasm"
}
mkdir -p "$out"
build default
# What a fabsh tile needs: upstream's interactive suggestion plus grid-introspection,
# which holds the grid refs, cell and row getters and tracked refs that core.mjs uses.
build trimmed '-Dvt-features=-all,+render-state,+input-encode,+selection,+color,+grid-introspection'
# The same plus snapshot: ghostty_tracked_grid_ref_snapshot needs it (see README).
build trimmed-snapshot '-Dvt-features=-all,+render-state,+input-encode,+selection,+color,+grid-introspection,+snapshot'
# Smallest that still reads cells, history and markers and encodes keys, mouse and paste.
build minimal '-Dvt-features=-all,+grid-introspection,+input-encode'
