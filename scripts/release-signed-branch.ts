#!/usr/bin/env bun
/**
 * Cut a release branch from the remote main and replay a local ref's tree on
 * it as one GitHub-signed commit (createCommitOnBranch).
 *
 * Usage: bun scripts/release-signed-branch.ts <branch> <source-ref> <headline>
 *   e.g. bun scripts/release-signed-branch.ts release/v2.6.0-signed HEAD "chore(release): v2.6.0"
 *
 * Fallback for a release PR from develop that main's signed-commit ruleset
 * blocks even with green checks (#1344). The resulting PR has a single commit,
 * and the script fails unless that commit's tree equals the source tree.
 * The API cannot set file modes, so new executables, symlinks, submodules and
 * mode changes are refused up front. The commit body records the develop
 * commit the release was cut from (Cut-From), which release-readiness.yml uses
 * as its boundary because the signed commit itself is not on develop.
 */
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface FileChangePlan {
  additions: string[]
  deletions: string[]
}

const REGULAR = '100644'
const EXECUTABLE = '100755'

/** Parse `git diff --raw -z --no-renames --no-abbrev` output into API file changes. */
export function planFileChanges(raw: string): FileChangePlan {
  const fields = raw.split('\0').filter((field) => field !== '')
  const plan: FileChangePlan = { additions: [], deletions: [] }
  for (let i = 0; i < fields.length; i += 2) {
    const meta = fields[i]
    const path = fields[i + 1]
    if (!meta?.startsWith(':') || path === undefined)
      throw new Error(`unexpected diff entry: ${meta}`)
    const [oldMode, newMode, , , status] = meta.slice(1).split(' ')
    if (status === 'D') {
      plan.deletions.push(path)
      continue
    }
    if (status !== 'A' && status !== 'M' && status !== 'T')
      throw new Error(`unsupported diff status ${status} for ${path}`)
    const keepsMode = status === 'M' && oldMode === newMode && newMode === EXECUTABLE
    if (newMode !== REGULAR && !keepsMode)
      throw new Error(
        `${path}: mode ${oldMode} -> ${newMode} cannot be written through the API; make the release commit locally with \`git commit -S\` instead`,
      )
    if (status !== 'A' && oldMode !== newMode)
      throw new Error(
        `${path}: mode change ${oldMode} -> ${newMode} cannot be written through the API`,
      )
    plan.additions.push(path)
  }
  return plan
}

function run(cmd: string, args: string[], input?: string): string {
  return execFileSync(cmd, args, { encoding: 'utf8', input, maxBuffer: 512 * 1024 * 1024 }).trim()
}

const MUTATION =
  'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid url } } }'

export function main(args: string[]): number {
  try {
    const [branch, sourceRef, headline] = args
    if (args.length !== 3 || !branch || !sourceRef || !headline)
      throw new Error('Usage: release-signed-branch.ts <branch> <source-ref> <headline>')

    const repo = run('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'])
    const remoteHead = (name: string) => {
      const sha = run('gh', ['api', `repos/${repo}/git/ref/heads/${name}`, '-q', '.object.sha'])
      try {
        run('git', ['cat-file', '-e', `${sha}^{commit}`])
      } catch {
        throw new Error(`${name} is at ${sha}, which is not in this clone; fetch ${name} first`)
      }
      return sha
    }
    const baseSha = remoteHead('main')
    const developSha = remoteHead('develop')
    const sourceSha = run('git', ['rev-parse', '--verify', `${sourceRef}^{commit}`])
    const sourceTree = run('git', ['rev-parse', `${sourceSha}^{tree}`])
    // A source that lacks main's latest commits would silently revert them.
    try {
      run('git', ['merge-base', '--is-ancestor', baseSha, sourceSha])
    } catch {
      throw new Error(
        `main ${baseSha.slice(0, 8)} is not an ancestor of ${sourceRef}; back-merge main into develop and cut the release again`,
      )
    }
    const cutFrom = run('git', ['merge-base', sourceSha, developSha])

    const plan = planFileChanges(
      run('git', ['diff', '--raw', '-z', '--no-renames', '--no-abbrev', baseSha, sourceSha]),
    )
    if (plan.additions.length + plan.deletions.length === 0)
      throw new Error(`${sourceRef} has the same tree as main; nothing to release`)

    const additions = plan.additions.map((path) => ({
      path,
      contents: execFileSync('git', ['show', `${sourceSha}:${path}`], {
        maxBuffer: 512 * 1024 * 1024,
      }).toString('base64'),
    }))
    const body = JSON.stringify({
      query: MUTATION,
      variables: {
        input: {
          branch: { repositoryNameWithOwner: repo, branchName: branch },
          expectedHeadOid: baseSha,
          message: { headline, body: `Cut-From: ${cutFrom}` },
          fileChanges: { additions, deletions: plan.deletions.map((path) => ({ path })) },
        },
      },
    })

    // Reuse a branch left at main by an earlier failed run; refuse anything else.
    let existing = ''
    try {
      existing = run('gh', ['api', `repos/${repo}/git/ref/heads/${branch}`, '-q', '.object.sha'])
    } catch {
      run('gh', [
        'api',
        '-X',
        'POST',
        `repos/${repo}/git/refs`,
        '-f',
        `ref=refs/heads/${branch}`,
        '-f',
        `sha=${baseSha}`,
      ])
    }
    if (existing && existing !== baseSha)
      throw new Error(`branch ${branch} exists at ${existing}, not main; pick another name`)
    const oid = run(
      'gh',
      ['api', 'graphql', '--input', '-', '-q', '.data.createCommitOnBranch.commit.oid'],
      body,
    )
    const tree = run('gh', ['api', `repos/${repo}/git/commits/${oid}`, '-q', '.tree.sha'])
    if (tree !== sourceTree)
      throw new Error(
        `signed commit ${oid} has tree ${tree}, expected ${sourceTree}; inspect and delete branch ${branch}`,
      )

    console.log(
      `${branch}: signed commit ${oid} on main ${baseSha.slice(0, 8)}, tree matches ${sourceRef} ` +
        `(${plan.additions.length} written, ${plan.deletions.length} deleted).`,
    )
    console.log(`Next: gh pr create --base main --head ${branch}`)
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2))
