#!/usr/bin/env bash
# Installs the two compilers the WebAssembly builds need, inside this repository (nothing system-wide but cargo's
# own bin directory):
#
#   .toolchain/emsdk     Emscripten, for the Mikiri engine (engine/build.sh finds it there)
#   wasm-bindgen-cli     the version rules/Cargo.toml pins, for the rules core (rules/build.sh)
#
# The Rust toolchain itself comes from rustup, by rules/rust-toolchain.toml.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# The Emscripten release the published build is made with: the same sources give the same WebAssembly.
EMSDK_VERSION="${EMSDK_VERSION:-7.0.5}"

if [[ ! -d "${ROOT}/.toolchain/emsdk" ]]; then
  mkdir -p "${ROOT}/.toolchain"
  git clone --depth 1 https://github.com/emscripten-core/emsdk.git "${ROOT}/.toolchain/emsdk"
fi
(cd "${ROOT}/.toolchain/emsdk" && ./emsdk install "${EMSDK_VERSION}" && ./emsdk activate "${EMSDK_VERSION}")

if ! command -v cargo >/dev/null 2>&1; then
  echo "error: cargo not found. Install Rust with rustup (https://rustup.rs) and run this again." >&2
  exit 1
fi
# The toolchain rules/rust-toolchain.toml names, with its WebAssembly target (a rustup that does not install it when
# asked like this installs it the first time cargo runs there).
(cd "${ROOT}/rules" && { rustup toolchain install >/dev/null 2>&1 || true; } && cargo --version)
if [[ "$(wasm-bindgen --version 2>/dev/null)" != "wasm-bindgen 0.2.100" ]]; then
  cargo install wasm-bindgen-cli --version 0.2.100 --locked
fi
echo "Toolchains ready."
