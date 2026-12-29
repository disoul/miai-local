#!/usr/bin/env bash
# Builds the rules engine (riichienv-core + table bindings) to WebAssembly.
# Output: rules/dist/miai_rules.js (ES module) + miai_rules_bg.wasm
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${HERE}"
cargo build --release --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir dist --out-name miai_rules \
  target/wasm32-unknown-unknown/release/miai_rules.wasm
echo "Built ${HERE}/dist/miai_rules.js"
