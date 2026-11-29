import type { On, ProcessRunResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const REPO = '/repo'
const WT = '/repo-wt'

const ok = (stdout = ''): ProcessRunResult => ({ exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false })
const fail = (stderr: string, stdout = ''): ProcessRunResult => ({ exitCode: 1, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false })

type Fake = {
  branches: Set<string>
  folders: Set<string>
  status: string
  wtRuns: string[][]
  /** What `git wt <branch> ...` answers, given the default. */
  create?: (branch: string, made: ProcessRunResult) => ProcessRunResult
}

/** A git with git-wt, just enough for the mod, beneath it in the chain. */
function fakeGit(on: On): Fake {
  const fake: Fake = { branches: new Set(), folders: new Set([REPO]), status: '', wtRuns: [] }
  on('fs.exists', (_, e) => ({ value: fake.folders.has(e.path) }))
  on('fs.stat', (_, e) => ({ value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false, ...(e.resolve && { realPath: e.path }) } }))
  on('process.run', (_, e) => ({ value: run(e.argv, e.init?.cwd) }))
  const run = (argv: readonly string[], cwdIn: string | undefined): ProcessRunResult => {
    const [cmd, ...args] = argv
    const cwd = cwdIn ?? REPO
    if (cmd !== 'git') return fail(`not found: ${cmd}`)
    const line = args.join(' ')
    if (line === 'rev-parse --show-toplevel') return cwd.startsWith('/outside') ? fail('not a git repository') : ok(`${REPO}\n`)
    if (line.startsWith('show-ref --verify --quiet refs/heads/')) {
      return fake.branches.has(line.slice('show-ref --verify --quiet refs/heads/'.length)) ? ok() : fail('')
    }
    if (line === 'symbolic-ref --quiet --short refs/remotes/origin/HEAD') return ok('origin/main\n')
    if (line === 'rev-parse HEAD') return ok('abc123\n')
    if (line === 'rev-parse --path-format=absolute --git-common-dir') return ok(`${REPO}/.git\n`)
    if (line.startsWith('status ')) return ok(fake.status)
    if (line.startsWith('rev-list --count ')) return ok('0\n')
    if (args[0] === 'wt') {
      fake.wtRuns.push(args)
      const flag = args[1]
      if (flag === '-d' || flag === '-D') {
        const branch = args[2]!
        if (flag === '-d' && fake.status !== '') return fail(`Error: worktree "${branch}" has untracked files, use -D to force deletion`)
        fake.folders.delete(`${WT}/${branch}`)
        fake.branches.delete(branch)
        return ok(`Deleted worktree and branch "${branch}"\n`)
      }
      const branch = args[2]!
      fake.branches.add(branch)
      fake.folders.add(`${WT}/${branch}`)
      const made = ok(`Preparing worktree\n${WT}/${branch}\n`)
      return fake.create ? fake.create(branch, made) : made
    }
    return fail(`unexpected: git ${line}`)
  }
  return fake
}

test('a worktree is made with git wt from the latest mainline, its name flattened', async ($, on) => {
  const fake = fakeGit(on)
  const made = await $.vcs.isolate({ name: 'feat/login', from: REPO, for: 'session', base: 'fresh' })

  expect(made).toEqual({ path: `${WT}/feat-login`, vcs: 'gitwt', branch: 'feat-login', revision: 'abc123' })
  expect(fake.wtRuns).toEqual([['wt', '--nocd', 'feat-login', 'origin/main']])
})

test('base head starts from HEAD, and an existing branch is switched to', async ($, on) => {
  const fake = fakeGit(on)
  await $.vcs.isolate({ name: 'agent-1', from: REPO, for: 'agent', agentId: 'a1', base: 'head' })
  await $.vcs.isolate({ name: 'agent-1', from: REPO, for: 'agent', agentId: 'a1', base: 'head' })

  expect(fake.wtRuns).toEqual([
    ['wt', '--nocd', 'agent-1', 'HEAD'],
    ['wt', '--nocd', 'agent-1'],
  ])
})

test('a worktree made before a failing wt.hook is still used', async ($, on) => {
  const fake = fakeGit(on)
  fake.create = (_, made) => ({ ...made, exitCode: 1, stderr: 'hook failed: mise install' })

  const made = await $.vcs.isolate({ name: 'x', from: REPO, for: 'session', base: 'head' })
  expect(made.path).toBe(`${WT}/x`)
})

test('git wt failing to make it refuses the isolation', async ($, on) => {
  const fake = fakeGit(on)
  fake.create = () => fail('fatal: invalid reference: origin/main')

  const made = await $.vcs.isolate({ name: 'x', from: REPO, for: 'session', base: 'fresh' })
  expect(made.deny).toMatch(/invalid reference/)
})

test('outside a Git repository the engine decides', async ($, on) => {
  fakeGit(on)
  on('vcs.isolate', () => ({ deny: 'beneath' }))

  const made = await $.vcs.isolate({ name: 'x', from: '/outside/dir', for: 'session', base: 'head' })
  expect(made.deny).toBe('beneath')
})

test('status lists what the worktree holds', async ($, on) => {
  const fake = fakeGit(on)
  fake.folders.add(`${WT}/x`)
  fake.status = ['?? new.txt', ' M src/a.ts', 'R  b.ts', 'a.ts', ''].join('\0')

  const status = await $.vcs.status({ path: `${WT}/x`, name: 'x', vcs: 'gitwt', since: 'abc123' })
  expect(status).toEqual({
    changes: [
      { path: 'new.txt', state: 'untracked' },
      { path: 'src/a.ts', state: 'modified' },
      { path: 'b.ts', state: 'added' },
      { path: 'a.ts', state: 'deleted' },
    ],
    unpublished: 0,
    revision: 'abc123',
  })
})

test('a clean worktree is removed with git wt -d from the main one', async ($, on) => {
  const fake = fakeGit(on)
  await $.vcs.isolate({ name: 'x', from: REPO, for: 'agent', agentId: 'a1', base: 'head' })

  const released = await $.vcs.release({ path: `${WT}/x`, name: 'x', vcs: 'gitwt', agentId: 'a1', isDiscard: false, reason: 'the subagent ended' })
  expect(released).toEqual({ isReleased: true })
  expect(fake.wtRuns.at(-1)).toEqual(['wt', '-d', 'x'])
})

test('a worktree that git wt -d keeps is reported kept, and a discard forces it', async ($, on) => {
  const fake = fakeGit(on)
  await $.vcs.isolate({ name: 'x', from: REPO, for: 'session', base: 'head' })
  fake.status = '?? new.txt\0'

  const kept = await $.vcs.release({ path: `${WT}/x`, name: 'x', vcs: 'gitwt', isDiscard: false, reason: 'ExitWorktree' })
  expect(kept.kept).toMatch(/untracked files/)

  const discarded = await $.vcs.release({ path: `${WT}/x`, name: 'x', vcs: 'gitwt', isDiscard: true, reason: 'ExitWorktree' })
  expect(discarded).toEqual({ isReleased: true })
  expect(fake.wtRuns.at(-1)).toEqual(['wt', '-D', 'x'])
})
