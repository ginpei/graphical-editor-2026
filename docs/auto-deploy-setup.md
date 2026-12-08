# Auto deploy setup guide

This guide is for an AI agent (or a person) that sets up the same auto deploy system in another repository.
All files you need are written in full in this guide. You do not need access to the source repository.

## What you get

- **Production deploy**: push to `main` deploys the SST stage `production` to AWS. A "Remove" workflow deletes it
- **PR preview**: add the label `preview` to a PR to deploy stage `pr-<number>`. A bot comment shows the state and URL. It is removed when the label is removed, when the PR is closed, or 2 hours after deploy
- **Claude on GitHub**: write `@claude` in an issue or PR to make Claude work on it. Claude also reviews each PR

## Requirements for the target repository

- Node.js app deployed with SST v3 or later (`sst` in `devDependencies`) to AWS
- `package-lock.json` exists (workflows use `npm ci` and npm cache)
- GitHub Actions is used
- `npm test` works. If the project has no tests, remove the `npm test` steps from `deploy.yml` and `preview.yml`

## Split of work

The agent adds files to the repository (Part 1).
A person does the settings in AWS and GitHub (Part 2). The agent must not try them, and must give the person the Part 2 steps with the values filled in (`<owner>`, `<repo>`, app name).

## Part 1: files (agent)

### 1-1. `sst.config.ts`

Keep the project's own resources. Check these points:

- `app().removal` is `"remove"`. Without it, `sst remove` leaves resources (DB and so on), and previews keep costing money
- `run()` returns an output named `url`. `deploy.yml` and `preview.yml` read it from `.sst/outputs.json`
- If the app is an `sst.aws.Service`, set `wait: true`, so `sst deploy` ends only after the new tasks run

Example (Express on ECS Fargate with RDS PostgreSQL):

```ts
/// <reference path="./.sst/platform/config.d.ts" />
export default $config({
  app() {
    const config = {
      home: "aws",
      name: "try-auto-todo",
      // Delete everything (including DB) on `sst remove`
      removal: "remove",
    } as const;
    return config;
  },
  async run() {
    // bastion: lets `sst dev` reach the DB in the VPC
    const vpc = new sst.aws.Vpc("Vpc", { bastion: true });
    const db = new sst.aws.Postgres("Db", { version: "18", vpc });
    const cluster = new sst.aws.Cluster("Cluster", { vpc });

    const web = new sst.aws.Service("Web", {
      cluster,
      dev: {
        command: "node --watch index.mjs",
      },
      // `pg` reads these env vars by default
      environment: {
        PGDATABASE: db.database,
        PGHOST: db.host,
        PGPASSWORD: db.password,
        PGPORT: $interpolate`${db.port}`,
        PGUSER: db.username,
      },
      loadBalancer: {
        rules: [{ forward: "3000/http", listen: "80/http" }],
      },
      // Finish `sst deploy` only after old tasks are replaced
      wait: true,
    });

    const outputs = { url: web.url };
    return outputs;
  },
});
```

### 1-2. Node version

The workflows use `node-version: 26`. Change it in all workflow files to match the project (for example the `Dockerfile` base image or `.nvmrc`).

### 1-3. Workflow files

Copy these files as they are. They do not include the app name; they read AWS values from repository variables.

#### `.github/workflows/deploy.yml`

```yaml
name: Deploy

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  id-token: write

concurrency:
  group: production
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    # Shows the URL in "Deployments" on the repo page
    environment:
      name: production
      url: ${{ steps.deploy.outputs.url }}
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          cache: npm
          node-version: 26
      - run: npm ci
      - run: npm test
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          aws-region: ${{ vars.AWS_REGION }}
          role-to-assume: ${{ vars.AWS_ROLE_ARN }}
      - id: deploy
        run: |
          npx sst deploy --stage production
          echo "url=$(jq -r .url .sst/outputs.json)" >> "$GITHUB_OUTPUT"
```

#### `.github/workflows/remove.yml`

```yaml
name: Remove

on:
  workflow_dispatch:

permissions:
  contents: read
  id-token: write

concurrency:
  group: production
  cancel-in-progress: false

jobs:
  remove:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          cache: npm
          node-version: 26
      - run: npm ci
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          aws-region: ${{ vars.AWS_REGION }}
          role-to-assume: ${{ vars.AWS_ROLE_ARN }}
      - run: npx sst remove --stage production
```

#### `.github/workflows/preview.yml`

```yaml
name: Preview

# Label "preview" on a PR -> deploy stage pr-<number>.
# Remove the label or close the PR -> remove the stage.
# State labels: preview:deploying, preview:ready, preview:failed.
# Label changes made by GITHUB_TOKEN do not start workflows, so no loop.

on:
  pull_request:
    types: [labeled, unlabeled, synchronize, closed]
  workflow_dispatch:
    inputs:
      pr:
        description: PR number to deploy
        required: true
        type: number

permissions:
  contents: read
  id-token: write
  issues: write
  pull-requests: write

env:
  GH_REPO: ${{ github.repository }}
  GH_TOKEN: ${{ github.token }}
  PR: ${{ github.event.pull_request.number || inputs.pr }}
  STAGE: pr-${{ github.event.pull_request.number || inputs.pr }}

jobs:
  deploy:
    if: |
      github.event_name == 'workflow_dispatch' || (
        github.event.pull_request.head.repo.full_name == github.repository && (
          (github.event.action == 'labeled' && github.event.label.name == 'preview') ||
          (github.event.action == 'synchronize' && contains(github.event.pull_request.labels.*.name, 'preview'))
        )
      )
    runs-on: ubuntu-latest
    # Set on jobs, not on the workflow. Each PR event makes a run, and a new
    # run in the group cancels the waiting one, so skipped runs must not join
    concurrency:
      group: preview-${{ github.event.pull_request.number || inputs.pr }}
      cancel-in-progress: false
    steps:
      - name: Check PR
        run: |
          [[ "$PR" =~ ^[0-9]+$ ]]
          # The pull_request event is checked in "if", but workflow_dispatch is not
          if [ "$(gh pr view "$PR" --json isCrossRepository --jq .isCrossRepository)" != "false" ]; then
            echo "PRs from forks are skipped"
            exit 1
          fi
      - uses: actions/checkout@v7
        with:
          ref: ${{ inputs.pr && format('refs/pull/{0}/head', inputs.pr) || '' }}
      # Mark first, so cleanup skips it and test failures are shown on the PR
      - name: Mark as deploying
        id: start
        run: |
          gh label create preview --force --color 0E8A16
          gh label create preview:deploying --force --color FBCA04
          gh label create preview:ready --force --color 0E8A16
          gh label create preview:failed --force --color D93F0B
          gh pr edit "$PR" --add-label preview,preview:deploying --remove-label preview:ready,preview:failed
          at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
          echo "at=$at" >> "$GITHUB_OUTPUT"
          # Read before the comment is overwritten. A stage may be left from an
          # earlier run if it was deployed (or started) and not marked as no stage
          prev=$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" --paginate \
            --jq '.[] | select(.body | startswith("<!-- preview -->")) | .body')
          if [[ "$prev" == *preview-deployed-at* && "$prev" != *preview-no-stage* ]]; then
            echo "had_stage=true" >> "$GITHUB_OUTPUT"
          fi
          .github/preview-comment.sh "$PR" "<!-- preview-deployed-at: $at -->
          Preview \`$STAGE\` is deploying. It takes about 10 to 15 minutes."
      - uses: actions/setup-node@v7
        with:
          cache: npm
          node-version: 26
      - run: npm ci
      - run: npm test
      - uses: aws-actions/configure-aws-credentials@v6
        with:
          aws-region: ${{ vars.AWS_REGION }}
          role-to-assume: ${{ vars.AWS_ROLE_ARN }}
      - id: deploy
        run: npx sst deploy --stage "$STAGE"
      - name: Mark as ready
        env:
          AT: ${{ steps.start.outputs.at }}
        run: |
          url=$(jq -r .url .sst/outputs.json)
          # Add "preview" again, because cleanup may have cleared it while deploying
          gh pr edit "$PR" --add-label preview,preview:ready --remove-label preview:deploying
          .github/preview-comment.sh "$PR" "<!-- preview-deployed-at: $AT -->
          Preview \`$STAGE\` is ready: $url

          It is removed 2 hours after $AT."
      - name: Mark as failed
        # Also on cancel, or preview:deploying stays and cleanup skips it forever
        if: (failure() || cancelled()) && steps.start.outcome == 'success'
        env:
          AT: ${{ steps.start.outputs.at }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
          DEPLOY: ${{ steps.deploy.outcome }}
          HAD_STAGE: ${{ steps.start.outputs.had_stage }}
        run: |
          gh pr edit "$PR" --add-label preview,preview:failed --remove-label preview:deploying
          # "skipped" means it failed before sst deploy, so this run made no stage
          if [ "$DEPLOY" = "skipped" ] && [ "$HAD_STAGE" != "true" ]; then
            .github/preview-comment.sh "$PR" "<!-- preview-deployed-at: $AT -->
          <!-- preview-no-stage -->
          Preview \`$STAGE\` failed before deploy (tests or install): $RUN_URL

          No environment was created. The labels are cleared 2 hours after $AT."
            exit 0
          fi
          .github/preview-comment.sh "$PR" "<!-- preview-deployed-at: $AT -->
          Preview \`$STAGE\` failed: $RUN_URL

          The environment is kept for checking. It is removed 2 hours after $AT."

  remove:
    if: |
      github.event.pull_request.head.repo.full_name == github.repository && (
        (github.event.action == 'unlabeled' && github.event.label.name == 'preview') ||
        (github.event.action == 'closed' && contains(github.event.pull_request.labels.*.name, 'preview'))
      )
    runs-on: ubuntu-latest
    concurrency:
      group: preview-${{ github.event.pull_request.number }}
      cancel-in-progress: false
    steps:
      # The merge ref of a closed PR may be gone, so use the default branch
      - uses: actions/checkout@v7
        with:
          ref: ${{ github.event.repository.default_branch }}
      - name: Check PR number
        run: '[[ "$PR" =~ ^[0-9]+$ ]]'
      - name: Check if a stage exists
        id: stage
        run: |
          if gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" --paginate \
            --jq '.[] | select(.body | startswith("<!-- preview -->")) | .body' \
            | grep -q 'preview-no-stage'; then
            echo "no_stage=true" >> "$GITHUB_OUTPUT"
          fi
      - if: steps.stage.outputs.no_stage != 'true'
        uses: actions/setup-node@v7
        with:
          cache: npm
          node-version: 26
      - if: steps.stage.outputs.no_stage != 'true'
        run: npm ci
      - if: steps.stage.outputs.no_stage != 'true'
        uses: aws-actions/configure-aws-credentials@v6
        with:
          aws-region: ${{ vars.AWS_REGION }}
          role-to-assume: ${{ vars.AWS_ROLE_ARN }}
      - if: steps.stage.outputs.no_stage != 'true'
        run: npx sst remove --stage "$STAGE"
      - name: Clear labels
        run: |
          gh pr edit "$PR" --remove-label preview,preview:deploying,preview:ready,preview:failed
          .github/preview-comment.sh "$PR" "Preview \`$STAGE\` is removed."
```

#### `.github/workflows/preview-cleanup.yml`

```yaml
name: Preview Cleanup

# Remove preview stages 2 hours after deploy started.
# Also remove stages left on closed PRs (when the remove job failed).
# A PR with the "preview" label is treated as having a stage.

on:
  schedule:
    - cron: "*/15 * * * *"
  workflow_dispatch:

permissions:
  contents: read
  id-token: write
  issues: write
  pull-requests: write

env:
  GH_REPO: ${{ github.repository }}
  GH_TOKEN: ${{ github.token }}

jobs:
  list:
    runs-on: ubuntu-latest
    outputs:
      prs: ${{ steps.list.outputs.prs }}
    steps:
      - id: list
        run: |
          prs=$(gh pr list --label preview --state all --limit 100 --json number --jq '[.[].number]')
          echo "prs=$prs" >> "$GITHUB_OUTPUT"

  cleanup:
    needs: list
    if: needs.list.outputs.prs != '[]'
    runs-on: ubuntu-latest
    concurrency:
      group: preview-cleanup-${{ matrix.pr }}
      cancel-in-progress: false
    strategy:
      fail-fast: false
      matrix:
        pr: ${{ fromJSON(needs.list.outputs.prs) }}
    # Do not join the preview-<PR> group of preview.yml. A new run in the
    # group cancels the waiting one, so a waiting remove or redeploy is lost
    env:
      PR: ${{ matrix.pr }}
      STAGE: pr-${{ matrix.pr }}
    steps:
      - uses: actions/checkout@v7
      - name: Check if expired
        id: check
        run: |
          [[ "$PR" =~ ^[0-9]+$ ]]
          # Check again here, because labels may have changed after the list job
          read -r state labels < <(gh pr view "$PR" --json state,labels --jq '[.state, ([.labels[].name] | join(","))] | @tsv')
          if [[ ",$labels," != *",preview,"* ]]; then
            echo "Label is gone, skip"
            exit 0
          fi
          if [[ ",$labels," == *",preview:deploying,"* ]]; then
            echo "Deploying now, skip"
            exit 0
          fi
          if [ "$state" != "OPEN" ]; then
            echo "reason=PR is closed" >> "$GITHUB_OUTPUT"
            exit 0
          fi
          at=$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" --paginate \
            --jq '.[] | select(.body | startswith("<!-- preview -->")) | .body' \
            | grep -o 'preview-deployed-at: [^ ]*' | sed -n 1p | cut -d' ' -f2)
          if [ -z "$at" ]; then
            echo "reason=deploy time is unknown" >> "$GITHUB_OUTPUT"
            exit 0
          fi
          age=$(( $(date +%s) - $(date -d "$at" +%s) ))
          if [ "$age" -lt 7200 ]; then
            echo "Deployed $age seconds ago, keep"
            exit 0
          fi
          echo "reason=2 hours passed" >> "$GITHUB_OUTPUT"
      - name: Check if a stage exists
        id: stage
        if: steps.check.outputs.reason
        run: |
          if gh api "repos/$GITHUB_REPOSITORY/issues/$PR/comments" --paginate \
            --jq '.[] | select(.body | startswith("<!-- preview -->")) | .body' \
            | grep -q 'preview-no-stage'; then
            echo "no_stage=true" >> "$GITHUB_OUTPUT"
          fi
      - if: steps.check.outputs.reason && steps.stage.outputs.no_stage != 'true'
        uses: actions/setup-node@v7
        with:
          cache: npm
          node-version: 26
      - if: steps.check.outputs.reason && steps.stage.outputs.no_stage != 'true'
        run: npm ci
      - if: steps.check.outputs.reason && steps.stage.outputs.no_stage != 'true'
        uses: aws-actions/configure-aws-credentials@v6
        with:
          aws-region: ${{ vars.AWS_REGION }}
          role-to-assume: ${{ vars.AWS_ROLE_ARN }}
      - if: steps.check.outputs.reason && steps.stage.outputs.no_stage != 'true'
        run: npx sst remove --stage "$STAGE"
      - name: Clear labels
        if: steps.check.outputs.reason
        env:
          REASON: ${{ steps.check.outputs.reason }}
        run: |
          gh pr edit "$PR" --remove-label preview,preview:deploying,preview:ready,preview:failed
          .github/preview-comment.sh "$PR" "Preview \`$STAGE\` is removed ($REASON)."
```

#### `.github/preview-comment.sh`

Make it executable: `chmod +x .github/preview-comment.sh` (and `git update-index --chmod=+x` if needed).

```bash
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
```

#### `.github/workflows/claude.yml`

```yaml
name: Claude Code

on:
  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
  issues:
    types: [opened, assigned]
  pull_request_review:
    types: [submitted]

jobs:
  claude:
    if: |
      (github.event_name == 'issue_comment' && contains(github.event.comment.body, '@claude')) ||
      (github.event_name == 'pull_request_review_comment' && contains(github.event.comment.body, '@claude')) ||
      (github.event_name == 'pull_request_review' && contains(github.event.review.body, '@claude')) ||
      (github.event_name == 'issues' && (contains(github.event.issue.body, '@claude') || contains(github.event.issue.title, '@claude')))
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      issues: write
      id-token: write
      actions: read # Required for Claude to read CI results on PRs
    steps:
      - name: Checkout repository
        uses: actions/checkout@v7
        with:
          fetch-depth: 1

      # Workaround for a bug in claude-code-action:
      # https://github.com/anthropics/claude-code-action/issues/1721
      # The action removes the checkout token only from .git/config,
      # but checkout keeps it in a file loaded by includeIf.
      # Move it into .git/config so the action can replace it with its own token.
      # Remove this step when the bug is fixed.
      - name: Move checkout credentials into .git/config
        run: |
          key="http.$GITHUB_SERVER_URL/.extraheader"
          header=$(git config --get "$key")
          for name in $(git config --local --name-only --get-regexp '^includeif\.'); do
            git config --local --unset-all "$name"
          done
          git config --local "$key" "$header"

      - name: Run Claude Code
        id: claude
        uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}

          # This is an optional setting that allows Claude to read CI results on PRs
          additional_permissions: |
            actions: read

          # Optional: Give a custom prompt to Claude. If this is not specified, Claude will perform the instructions specified in the comment that tagged it.
          # prompt: 'Update the pull request description to include a summary of changes.'

          # Optional: Add claude_args to customize behavior and configuration
          # See https://github.com/anthropics/claude-code-action/blob/main/docs/usage.md
          # or https://code.claude.com/docs/en/cli-reference for available options
          # claude_args: '--allowed-tools Bash(gh pr *)'

      - name: Report failure
        if: failure()
        env:
          GH_TOKEN: ${{ github.token }}
          NUMBER: ${{ github.event.issue.number || github.event.pull_request.number }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
        run: |
          gh issue comment "$NUMBER" --repo "$GITHUB_REPOSITORY" --body "Claude failed: $RUN_URL"
```

#### `.github/workflows/claude-code-review.yml`

```yaml
name: Claude Code Review

on:
  pull_request:
    types: [opened, synchronize, ready_for_review, reopened]
    # Optional: Only run on specific file changes
    # paths:
    #   - "src/**/*.ts"
    #   - "src/**/*.tsx"
    #   - "src/**/*.js"
    #   - "src/**/*.jsx"

jobs:
  claude-review:
    # Optional: Filter by PR author
    # if: |
    #   github.event.pull_request.user.login == 'external-contributor' ||
    #   github.event.pull_request.user.login == 'new-developer' ||
    #   github.event.pull_request.author_association == 'FIRST_TIME_CONTRIBUTOR'

    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: read
      issues: read
      id-token: write

    steps:
      - name: Checkout repository
        uses: actions/checkout@v7
        with:
          fetch-depth: 1

      - name: Run Claude Code Review
        id: claude-review
        uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          # Review PRs that the Claude bot made from issues
          allowed_bots: 'claude'
          plugin_marketplaces: 'https://github.com/anthropics/claude-code.git'
          plugins: 'code-review@claude-code-plugins'
          prompt: '/code-review:code-review --comment ${{ github.repository }}/pull/${{ github.event.pull_request.number }}'
          claude_args: '--allowedTools "mcp__github_inline_comment__create_inline_comment"'
          # See https://github.com/anthropics/claude-code-action/blob/main/docs/usage.md
          # or https://code.claude.com/docs/en/cli-reference for available options

```

### 1-4. How the preview works (for changes)

- Labels: `preview` (user wants it), `preview:deploying`, `preview:ready`, `preview:failed` (set by the workflow). The workflow creates the labels itself
- State is kept in one bot comment that starts with `<!-- preview -->`. Hidden markers in it:
  - `preview-deployed-at: <time>`: used by cleanup for the 2 hour limit
  - `preview-no-stage`: deploy failed before `sst deploy`, so there is nothing to remove
- Label changes by `GITHUB_TOKEN` do not start workflows, so there is no loop
- `concurrency` is set on jobs, not on the workflow. A new run in a group cancels the waiting one, so skipped runs must not join
- Cleanup skips PRs with `preview:deploying`
- PRs from forks are skipped. Do not widen this and do not use `pull_request_target`: PR code runs with admin AWS credentials

### 1-5. README

Add a short section to the project README: how to start and stop production, how to use the `preview` label, and the cost note (production and each preview cost about $60 to 70 per month with the example setup; one 2 hour preview is about $0.2 to 0.3).

## Part 2: AWS and GitHub settings (person)

Add the tag `project` = `<app name>` to everything you make, so you can find it when you delete.

1. Check the OIDC `sub` format of the repo:
   ```sh
   gh api repos/<owner>/<repo>/actions/oidc/customization/sub
   ```
   - `use_immutable_subject` is `false`: nothing to copy
   - `use_immutable_subject` is `true`: copy the `sub_claim_prefix` value
2. OIDC provider: AWS console > IAM > Identity providers > Add provider
   - Provider type: OpenID Connect
   - Provider URL: `https://token.actions.githubusercontent.com`
   - Audience: `sts.amazonaws.com`
   - If it is already in the list, skip this step and use it
3. IAM role: IAM > Roles > Create role
   - Trusted entity type: Web identity
   - Identity provider: `token.actions.githubusercontent.com`, Audience: `sts.amazonaws.com`
   - GitHub organization: `<owner>`, GitHub repository: `<repo>`
   - Permissions: `AdministratorAccess` (SST needs wide rights)
   - Role name: for example `<app name>-github-deploy`
   - Copy the role ARN
   - Only if `use_immutable_subject` was `true`: Trust relationships > Edit trust policy, set `"token.actions.githubusercontent.com:sub": "<sub_claim_prefix>:*"`
4. Check the trust policy allows `pull_request`, `ref:refs/heads/main` and `environment:production`. `repo:<owner>/<repo>:*` covers all. PR deploy and remove use `pull_request`; cleanup, running "Preview" by hand and "Remove" use `ref:refs/heads/main`; "Deploy" uses `environment:production`
5. GitHub repo > Settings > Secrets and variables > Actions > Variables > Repository variables (not Environment variables):
   - `AWS_ROLE_ARN`: the role ARN
   - `AWS_REGION`: for example `us-east-1`
6. Claude:
   - Install the Claude GitHub App on the repo: https://github.com/apps/claude
   - Make a token with `claude setup-token` on your machine
   - Add it as repository secret `CLAUDE_CODE_OAUTH_TOKEN` (Settings > Secrets and variables > Actions > Secrets)
   - Running `/install-github-app` in Claude Code also does these steps

## Check

1. Push to `main`. The "Deploy" run log shows `url: http://...` at the end of the `sst deploy` step, and the repo page shows the URL in "Deployments". It may show an error for 1 or 2 minutes until the server starts
2. Open a PR and add the label `preview`. A bot comment shows the URL in about 10 to 15 minutes. Remove the label and check the comment says it is removed
3. Write `@claude hello` in an issue. Claude replies

## Delete everything

1. Run the "Remove" workflow. Remove the `preview` label from PRs that have previews
2. In IAM, delete the deploy role
3. In IAM, delete the OIDC provider, only if no other project uses it
4. Only if there are no other SST apps in the account and region: delete S3 buckets and ECR repositories starting with `sst-`, and SSM parameters under `/sst/`
5. In GitHub repo > Settings > Environments, delete `production`
6. In Resource Groups & Tag Editor, search for the `project` tag. Check Billing a few days later
