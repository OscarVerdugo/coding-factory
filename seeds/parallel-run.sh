#!/usr/bin/env bash
# Run one headless agent per spec, each in its own git worktree, in parallel.
# Usage (from the repo root): ./parallel-run.sh BOOK-12 BOOK-13
# Each run's JSON result (it includes total_cost_usd) is saved to runs/<spec>.json for your metrics.
set -euo pipefail
root=$(pwd)
mkdir -p "$root/runs"

for spec in "$@"; do
  (
    dir="$root/../wt-$spec"
    git worktree add -q "$dir" -b "agent/$spec" main
    cd "$dir"
    npm ci --silent
    start=$(date +%s)
    claude -p "Implement specs/$spec.md following CLAUDE.md. Use the reviewer subagent before finishing. Commit with message '$spec: <summary>'." \
      --output-format json \
      --permission-mode acceptEdits \
      > "$root/runs/$spec.raw.json" || true
    secs=$(( $(date +%s) - start ))
    jq --arg spec "$spec" --argjson secs "$secs" '. + {spec: $spec, wall_seconds: $secs}' \
      "$root/runs/$spec.raw.json" > "$root/runs/$spec.json"
    echo "done: $spec ($secs s)"
  ) &
done
wait
echo "Now review each branch (git log -p main..agent/<spec>), then push and open PRs."
