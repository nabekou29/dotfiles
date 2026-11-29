import { commandName, parseCommands, type Argv } from './shell'

type Rule = (argv: Argv) => string | undefined

const AWK = new Set(['awk', 'gawk', 'mawk', 'nawk'])
const SED = new Set(['sed', 'gsed'])

const noAwk: Rule = argv =>
  AWK.has(commandName(argv[0]!))
    ? "Use of 'awk' is prohibited. Use 'perl' instead. Example: perl -lane 'print $F[0]' file.txt"
    : undefined

const noSed: Rule = argv =>
  SED.has(commandName(argv[0]!))
    ? "Use of 'sed' is prohibited. Use 'perl' instead. Example: perl -pi -e 's/old/new/g' file.txt"
    : undefined

type Git = { sub: string; args: Argv }

// Global options of git that take the next argument as their value.
const GIT_GLOBALS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env'])

function gitOf(argv: Argv): Git | undefined {
  const name = commandName(argv[0]!)
  if (name === 'git-wt') return { sub: 'wt', args: argv.slice(1) }
  if (name !== 'git') return undefined
  let i = 1
  while (i < argv.length && argv[i]!.startsWith('-')) {
    i += GIT_GLOBALS_WITH_VALUE.has(argv[i]!) ? 2 : 1
  }
  const sub = argv[i]
  return sub === undefined ? undefined : { sub, args: argv.slice(i + 1) }
}

/** Whether `-xyz` sets `flag` before reaching an option that takes the rest as its value. */
function clusterHas(arg: string, flag: string, takesValue: string): boolean {
  if (!/^-[A-Za-z]+$/.test(arg)) return false
  for (const c of arg.slice(1)) {
    if (c === flag) return true
    if (takesValue.includes(c)) return false
  }
  return false
}

const noForcePush: Rule = argv => {
  const git = gitOf(argv)
  if (git?.sub !== 'push') return undefined
  const withValue = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec'])
  for (let i = 0; i < git.args.length; i++) {
    const a = git.args[i]!
    if (withValue.has(a)) {
      i++
      continue
    }
    const isForce =
      a === '--force' ||
      a === '--force-with-lease' ||
      a.startsWith('--force-with-lease=') ||
      clusterHas(a, 'f', 'o') ||
      // A refspec led by `+` force-updates that ref.
      (a.startsWith('+') && a.length > 1)
    if (isForce) {
      return 'Force push (--force / --force-with-lease / a +refspec) is prohibited. Ask the user to execute it if needed.'
    }
  }
  return undefined
}

const ADD_EVERYTHING = new Set(['.', './', ':/', ':/:', '*', ':(top)'])

const noAddAll: Rule = argv => {
  const git = gitOf(argv)
  if (git?.sub !== 'add') return undefined
  let isPathspecOnly = false
  for (const a of git.args) {
    if (!isPathspecOnly && a === '--') {
      isPathspecOnly = true
      continue
    }
    const isAll = isPathspecOnly
      ? ADD_EVERYTHING.has(a)
      : a === '--all' ||
        a === '--update' ||
        a === '--no-ignore-removal' ||
        clusterHas(a, 'A', '') ||
        clusterHas(a, 'u', '') ||
        ADD_EVERYTHING.has(a)
    if (isAll) return 'Do not git-add all files. Specify the file name(s) to add.'
  }
  return undefined
}

const noCommitAll: Rule = argv => {
  const git = gitOf(argv)
  if (git?.sub !== 'commit') return undefined
  const withValue = new Set(['-m', '-C', '-c', '-F', '-t', '--message', '--file', '--template', '--reuse-message', '--reedit-message', '--author', '--date', '--fixup', '--squash', '--trailer'])
  for (let i = 0; i < git.args.length; i++) {
    const a = git.args[i]!
    if (a === '--') break
    if (withValue.has(a)) {
      i++
      continue
    }
    if (a === '--all' || clusterHas(a, 'a', 'mCcFtSu')) {
      return 'Do not commit with -a / --all, which stages every modified file. git add the file(s) by name, then commit.'
    }
  }
  return undefined
}

const noGitWorktree: Rule = argv => {
  const git = gitOf(argv)
  if (git?.sub !== 'worktree') return undefined
  // Listing changes nothing, and is how a worktree's path is found.
  if (git.args[0] === 'list') return undefined
  return "Use 'git wt' (git-wt) instead of 'git worktree'. Example: git wt <branch>"
}

// Words that read as a subcommand but that git-wt takes as the name of a
// worktree to create, since it has no subcommands.
const WT_NOT_SUBCOMMANDS = new Set([
  'prune', 'delete', 'remove', 'rm', 'list', 'ls', 'help',
  'add', 'new', 'create', 'switch', 'checkout', 'clean', 'status', 'move', 'mv', 'rename',
])

// git-wt options that take the next argument as their value.
const WT_WITH_VALUE = new Set(['-b', '--basedir', '--copy', '--nocopy', '--symlink', '--hook', '--deletehook', '--remover'])

type WtCall = { mode: 'create' | 'delete' | 'rename'; targets: string[]; branch?: string }

function wtOf(argv: Argv): WtCall | undefined {
  const git = gitOf(argv)
  if (git?.sub !== 'wt') return undefined
  let mode: WtCall['mode'] = 'create'
  let branch: string | undefined
  const targets: string[] = []
  for (let i = 0; i < git.args.length; i++) {
    const a = git.args[i]!
    if (a === '-d' || a === '-D') mode = 'delete'
    else if (a === '-m' || a === '-M') mode = 'rename'
    else if (a === '-b') branch = git.args[++i]
    else if (WT_WITH_VALUE.has(a)) i++
    else if (!a.startsWith('-')) targets.push(a)
  }
  return { mode, targets, branch }
}

const noWtPseudoSubcommand: Rule = argv => {
  const wt = wtOf(argv)
  if (wt?.mode !== 'create' || wt.targets[0] === undefined) return undefined
  if (!WT_NOT_SUBCOMMANDS.has(wt.targets[0])) return undefined
  return `Unknown 'git wt' subcommand. 'git wt <name>' would CREATE a worktree named '<name>'. Correct usage:
  - Delete a worktree: git wt -d <branch>  (safe) / git wt -D <branch> (force)
  - Rename a worktree: git wt -m [<old>] <new>
  - List worktrees:    git wt
  - Help:              git wt --help`
}

const isPathLike = (a: string): boolean => /^(\/|\.\.?(\/|$)|~)/.test(a)

const noSlashInWtBranch: Rule = argv => {
  const wt = wtOf(argv)
  if (wt === undefined || wt.mode === 'delete') return undefined
  // The name being created: the first target (an existing worktree may be
  // named by its path instead), the last one when renaming, and -b's value.
  // A start-point such as origin/main is a ref, not a new name.
  const named = wt.mode === 'rename' ? wt.targets.at(-1) : wt.targets[0]
  const names = [named, wt.branch].filter((n): n is string => n !== undefined && !isPathLike(n))
  if (!names.some(n => n.includes('/'))) return undefined
  return "Branch name must NOT contain '/'. Use '-' instead (e.g., 'feat-login' not 'feat/login'). This avoids nested directory structures in the worktree base directory."
}

const RULES: readonly Rule[] = [
  noAwk,
  noSed,
  noForcePush,
  noAddAll,
  noCommitAll,
  noGitWorktree,
  noWtPseudoSubcommand,
  noSlashInWtBranch,
]

/** Every distinct reason the command line breaks a rule, in rule order. */
export function findViolations(command: string): string[] {
  const commands = parseCommands(command)
  const found: string[] = []
  for (const rule of RULES) {
    for (const argv of commands) {
      const reason = rule(argv)
      if (reason !== undefined && !found.includes(reason)) found.push(reason)
    }
  }
  return found
}
