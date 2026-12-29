#!/usr/bin/env bash
# Fetches everything the build needs that this repository does not hold, at pinned revisions:
#
#   upstream/mikiri              the inference engine (C++, MIT)                 -> engine/dist (WebAssembly)
#   upstream/RiichiEnv           the rules core (Rust, Apache-2.0)               -> rules/dist  (WebAssembly)
#   upstream/miai-riichi-viewer  the interface (TypeScript/React, CPAL-1.0)      -> built into the app unchanged
#   models/                      the Miai model weights (Miai Model License 1.0)
#
# Run once after cloning; it is safe to run again.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

fetch() { # name url revision
  local dir="${ROOT}/upstream/$1"
  if [[ ! -d "${dir}/.git" ]]; then
    git clone --quiet "$2" "${dir}"
  fi
  git -C "${dir}" fetch --quiet --tags origin
  git -C "${dir}" -c advice.detachedHead=false checkout --quiet "$3"
  echo "upstream/$1 at $(git -C "${dir}" rev-parse --short HEAD)"
}

mkdir -p "${ROOT}/upstream" "${ROOT}/models"
fetch mikiri             https://github.com/nanomena/mikiri             c1d6fb4
fetch RiichiEnv          https://github.com/smly/RiichiEnv              v0.4.12
fetch miai-riichi-viewer https://github.com/nanomena/miai-riichi-viewer 4f1d6a5

RELEASE="https://github.com/nanomena/mikiri/releases/download/v2613"
cd "${ROOT}/models"
for file in riichi-4p-2613.safetensors riichi-4p-H-2613.safetensors MODEL-LICENSE.txt; do
  if [[ ! -s "${file}" ]]; then
    echo "downloading ${file}"
    curl -fL --retry 3 -o "${file}.partial" "${RELEASE}/${file}"
    mv "${file}.partial" "${file}"
  fi
done
sha256sum --check --quiet <<'SUMS'
18fcb4e40aab77cb4d652614c27719f87ad446c97b5a6a218fa3cb1c30ef6a69  riichi-4p-2613.safetensors
cc3edb79e24d804e14a33300029aba920b00d701b7e6d000c56cbc04f65d90d1  riichi-4p-H-2613.safetensors
b11e4bdff0567412fb02aa0825bf3b4ffed9e3bde3f2703544c394a20b8e2f3b  MODEL-LICENSE.txt
SUMS
echo "models verified"

cd "${ROOT}/web"
npm ci --no-audit --no-fund
echo "Ready. Build with: npm run build"
