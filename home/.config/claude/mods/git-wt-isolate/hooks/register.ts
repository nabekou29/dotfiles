import type { EngineInterface, ProcessRunResult, Register, VcsChange } from 'claude-code'

// The label this mod's worktrees carry at vcs.status and vcs.release, so that
// a worktree the engine made itself keeps the engine's own handling.
const VCS = 'gitwt'

// git-wt runs the repository's wt.hook commands (installs, direnv) while it
// creates a worktree, which can outlast process.run's 30-second default.
const CREATE_TIMEOUT_MS = 5 * 60_000

const git = (
  $: EngineInterface,
  cwd: string,
  args: readonly string[],
  timeoutMs?: number,
): Promise<ProcessRunResult> => $.process.run(['git', ...args], timeoutMs === undefined ? { cwd } : { cwd, timeoutMs })

const tail = (text: string, lines = 5): string => text.trim().split('\n').slice(-lines).join('\n')

// The worktree base directory is laid out by branch name, and branch names
// here use '-' instead of '/', so a nested name is flattened.
const branchOf = (name: string): string => name.replaceAll('/', '-')

const hasBranch = async ($: EngineInterface, cwd: string, branch: string): Promise<boolean> =>
  (await git($, cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])).exitCode === 0

/** `fresh` starts from origin's default branch as last fetched, `head` from what `from` has now. */
async function startPointOf($: EngineInterface, cwd: string, base: 'fresh' | 'head'): Promise<string> {
  if (base === 'head') return 'HEAD'
  const ref = await git($, cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  return ref.exitCode === 0 && ref.stdout.trim() !== '' ? ref.stdout.trim() : 'HEAD'
}

/** The main working tree of the repository a worktree belongs to. */
async function mainRootOf($: EngineInterface, worktree: string): Promise<string | undefined> {
  const dir = await git($, worktree, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (dir.exitCode !== 0) return undefined
  const common = dir.stdout.trim().replace(/\/$/, '')
  return common.endsWith('/.git') ? common.slice(0, -'/.git'.length) : undefined
}

/** Reads `git status --porcelain=v1 -z`. */
function changesOf(porcelain: string): VcsChange[] {
  const fields = porcelain.split('\0')
  const changes: VcsChange[] = []
  for (let i = 0; i < fields.length; i++) {
    const entry = fields[i]!
    if (entry.length < 4) continue
    const xy = entry.slice(0, 2)
    const path = entry.slice(3)
    if (xy === '??') changes.push({ path, state: 'untracked' })
    else if (xy.includes('U') || xy === 'AA' || xy === 'DD') changes.push({ path, state: 'conflict' })
    else if (xy[0] === 'R' || xy[0] === 'C') {
      // The source path follows in its own field.
      const from = fields[++i]
      changes.push({ path, state: 'added' })
      if (xy[0] === 'R' && from) changes.push({ path: from, state: 'deleted' })
    } else if (xy.includes('D')) changes.push({ path, state: 'deleted' })
    else if (xy.includes('A')) changes.push({ path, state: 'added' })
    else changes.push({ path, state: 'modified' })
  }
  return changes
}

export const register: Register = on => {
  // Worktrees for EnterWorktree, --worktree and subagents' isolation are made
  // with git-wt, so they land in wt.basedir with wt.copy / wt.symlink / wt.hook
  // applied, like the ones made by hand.
  on('vcs.isolate', async ($, e, next) => {
    const top = await git($, e.from, ['rev-parse', '--show-toplevel'])
    if (top.exitCode !== 0) return next(e)

    const branch = branchOf(e.name)
    // An existing branch is switched to, so asking twice gives the same worktree.
    const startPoint = (await hasBranch($, e.from, branch)) ? [] : [await startPointOf($, e.from, e.base)]
    const made = await git($, e.from, ['wt', '--nocd', branch, ...startPoint], CREATE_TIMEOUT_MS)

    // git-wt prints the worktree's path last, and exits non-zero after a
    // failing wt.hook even though the worktree was made.
    const printed = made.stdout.trim().split('\n').at(-1) ?? ''
    const isMade = printed.startsWith('/') && (await $.fs.exists(printed))
    if (!isMade) return { deny: `git wt ${branch} failed:\n${tail(made.stderr || made.stdout)}` }
    if (made.exitCode !== 0) {
      try {
        $.ui.toast(`git wt ${branch}: a wt.hook failed\n${tail(made.stderr, 3)}`)
      } catch {
        // No surface to show it on yet (a launch with --worktree).
      }
    }

    const path = (await $.fs.stat(printed, { resolve: true })).realPath ?? printed
    const head = await git($, path, ['rev-parse', 'HEAD'])
    return {
      path,
      vcs: VCS,
      branch,
      ...(head.exitCode === 0 && { revision: head.stdout.trim() }),
    }
  })
    // A hook that throws is skipped, and the engine would make its own worktree.
    .catch(($, e, next) => (next.called ? next(e) : { deny: `${$.plugin.name} failed to make a worktree with git wt` }))

  on('vcs.status', { vcs: VCS }, async ($, e) => {
    if (!(await $.fs.exists(e.path))) return { changes: [], unpublished: 0 }

    const status = await git($, e.path, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
    if (status.exitCode !== 0) return { unknown: tail(status.stderr) || 'git status failed' }
    const head = await git($, e.path, ['rev-parse', 'HEAD'])
    if (head.exitCode !== 0) return { unknown: tail(head.stderr) || 'git rev-parse failed' }

    // Commits made in the worktree that no remote branch holds: a discard
    // deletes the branch, and them with it.
    const range = e.since === undefined ? ['HEAD'] : [`${e.since}..HEAD`]
    const count = await git($, e.path, ['rev-list', '--count', ...range, '--not', '--remotes'])
    if (count.exitCode !== 0) return { unknown: tail(count.stderr) || 'git rev-list failed' }

    return {
      changes: changesOf(status.stdout),
      unpublished: Number.parseInt(count.stdout.trim(), 10) || 0,
      revision: head.stdout.trim(),
    }
  }).catch(() => ({ unknown: 'the status check failed' }))

  on('vcs.release', { vcs: VCS }, async ($, e) => {
    if (!(await $.fs.exists(e.path))) return { isReleased: true }

    // The session may still stand in the worktree, so git-wt runs from the main one.
    const main = await mainRootOf($, e.path)
    if (main === undefined) return { kept: `could not find the main worktree of ${e.path}` }

    const branch = branchOf(e.name)
    const removed = await git($, main, ['wt', e.isDiscard ? '-D' : '-d', branch], CREATE_TIMEOUT_MS)
    // `-d` stops short, exiting 0 or not, when the worktree holds changes.
    if (await $.fs.exists(e.path)) return { kept: tail(removed.stderr || removed.stdout) || `git wt -d ${branch} kept it` }
    if (removed.exitCode !== 0) return { kept: tail(removed.stderr) }

    // `-d` keeps a branch that is not fully merged.
    return (await hasBranch($, main, branch)) ? { isReleased: true, note: `branch ${branch} was kept` } : { isReleased: true }
  }).catch(() => ({ kept: 'the removal failed' }))
}
