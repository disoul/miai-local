#!/usr/bin/env bash
# Builds the Mikiri inference engine (C++17) to WebAssembly (SIMD128) with Emscripten.
# Output: engine/dist/mikiri.mjs + mikiri.wasm, single-threaded: the app gets its parallelism from running one
# instance per Web Worker. The engine's own catalog of bots (mikiri.json) is embedded in the module.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${HERE}/.." && pwd)"
MIKIRI="${MIKIRI_SRC:-${ROOT}/upstream/mikiri}"
OUT="${HERE}/dist"

if ! command -v emcc >/dev/null 2>&1; then
  if [[ -f "${ROOT}/.toolchain/emsdk/emsdk_env.sh" ]]; then
    # shellcheck disable=SC1091
    source "${ROOT}/.toolchain/emsdk/emsdk_env.sh" >/dev/null 2>&1
  else
    echo "error: emcc not found; install emsdk (see README)" >&2
    exit 1
  fi
fi

mkdir -p "${OUT}"

EXPORTS=(
  _malloc _free
  _mikiri_last_error
  _mikiri_model_load_bytes _mikiri_model_destroy _mikiri_model_info _mikiri_model_ring_info
  _mikiri_ring_create _mikiri_ring_clone _mikiri_ring_reset _mikiri_ring_position
  _mikiri_ring_valid_length _mikiri_ring_storage_bytes _mikiri_ring_destroy
  _mikiri_workspace_create _mikiri_workspace_destroy
  _mikiri_advance_v2 _mikiri_probe_v2
  _mikiri_load_bots _mikiri_bot_id _mikiri_bot_scoring_v2
  _mikiri_projector_create_v2 _mikiri_projector_destroy _mikiri_projector_step
  _mikiri_session_create_v2 _mikiri_session_destroy _mikiri_session_reset_hand
  _mikiri_session_cache_bytes _mikiri_session_export_cache _mikiri_session_import_cache
  _mikiri_session_feed_json _mikiri_session_probe_json
  _mikiri_session_apply_and_project _mikiri_session_consume_pending_riichi_json
  _mikiri_session_project_probe _mikiri_session_format_external_result_json
)
EXPORTED_FUNCTIONS="$(IFS=,; echo "${EXPORTS[*]}")"

build() {
  local name="$1"; shift
  em++ -std=c++17 -O3 -msimd128 -fexceptions -fno-rtti \
    -I"${MIKIRI}/src" \
    "${MIKIRI}/src/mikiri/core/model.cpp" \
    "${MIKIRI}/src/mikiri/core/sha256.cpp" \
    "${MIKIRI}/src/mikiri/core/gemm.cpp" \
    "${MIKIRI}/src/mikiri/core/runtime.cpp" \
    "${MIKIRI}/src/mikiri/core/c_api.cpp" \
    "${MIKIRI}/src/mikiri/riichi/dp_distance.cpp" \
    "${MIKIRI}/src/mikiri/riichi/projection.cpp" \
    "${MIKIRI}/src/mikiri/riichi/bots.cpp" \
    "${MIKIRI}/src/mikiri/riichi/mjai_session.cpp" \
    "${MIKIRI}/src/mikiri/riichi/session_cache.cpp" \
    "${MIKIRI}/src/mikiri/riichi/session_c_api.cpp" \
    --embed-file "${MIKIRI}/mikiri.json@/mikiri.json" \
    -sFORCE_FILESYSTEM=1 \
    -sMODULARIZE=1 -sEXPORT_ES6=1 \
    -sENVIRONMENT=web,worker,node \
    -sALLOW_MEMORY_GROWTH=1 \
    -sINITIAL_MEMORY=134217728 \
    -sMAXIMUM_MEMORY=2147483648 \
    -sEXPORTED_FUNCTIONS="${EXPORTED_FUNCTIONS}" \
    -sEXPORTED_RUNTIME_METHODS='["UTF8ToString","stringToUTF8","lengthBytesUTF8","HEAP8","HEAP16","HEAP32","HEAPU8","HEAPU16","HEAPF32","HEAPF64"]' \
    "$@" \
    -o "${OUT}/${name}.mjs"
  echo "Built ${OUT}/${name}.mjs"
}

build mikiri
