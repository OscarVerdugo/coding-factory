#!/usr/bin/env bash
# Stop hook: runs when the agent tries to finish. Exit code 2 blocks the stop and
# sends stderr back to the agent, so it must fix the problem before it can say "done".
cd "$CLAUDE_PROJECT_DIR" || exit 0

if ! out=$(npm run --silent typecheck 2>&1); then
  echo "Typecheck failed. Fix these errors before finishing:" >&2
  echo "$out" | tail -40 >&2
  exit 2
fi

if ! out=$(npm test --silent 2>&1); then
  echo "Tests failed. Fix the code (not the tests, unless the spec changes the behavior):" >&2
  echo "$out" | tail -60 >&2
  exit 2
fi

exit 0
