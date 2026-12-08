#!/usr/bin/env bash
# Create or update the preview status comment on a PR.
# Usage: preview-comment.sh <pr> <body>
set -euo pipefail

pr="$1"
marker="<!-- preview -->"
body="$marker
$2"

id=$(gh api "repos/$GITHUB_REPOSITORY/issues/$pr/comments" --paginate \
  --jq ".[] | select(.body | startswith(\"$marker\")) | .id" | sed -n 1p)

if [ -z "$id" ]; then
  gh pr comment "$pr" --body "$body"
  exit 0
fi

gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$id" -f body="$body" > /dev/null
