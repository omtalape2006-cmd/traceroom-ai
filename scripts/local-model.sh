#!/usr/bin/env bash
# Optional reproducible CPU provider for Ubuntu 24.04 x86_64.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .local-model
cd .local-model
# flock releases the lock when this process exits, including interrupted downloads.
exec 9>runtime.lock
flock -n 9 || { echo "The local model is already starting or running." >&2; exit 1; }
fetch_asset() {
  local file="$1" digest="$2" url="$3"
  if [[ ! -f "$file" ]]; then
    curl --fail --location --retry 2 --silent --show-error --output "$file.part" "$url"
    echo "$digest  $file.part" | sha256sum --check --status
    mv "$file.part" "$file"
  fi
  echo "$digest  $file" | sha256sum --check
}
archive=llama-b13098-bin-ubuntu-x64.tar.gz
weights=Qwen3-1.7B-Q4_K_M.gguf
fetch_asset "$archive" 6e9891c4d3af850a1f879aae301e2cc0c45f30d5da2efae9551788cfe2e627e8 \
  "https://github.com/ggml-org/llama.cpp/releases/download/b13098/$archive"
fetch_asset "$weights" b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897 \
  "https://huggingface.co/unsloth/Qwen3-1.7B-GGUF/resolve/d7f544eead698dbd1f15126ef60b45a1e1933222/$weights"
mkdir -p runtime
tar -xzf "$archive" --strip-components=1 -C runtime
exec runtime/llama-server --no-webui --cors-origins http://127.0.0.1:18173 --no-warmup -m "$weights" --alias traceroom-qwen --host 127.0.0.1 --port 18173 \
  --threads 2 --ctx-size 8192 --parallel 1 --reasoning off --jinja --temp 0
