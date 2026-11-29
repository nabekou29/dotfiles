import { describe, expect, test } from 'claude-code/testing'

import { findViolations } from '../hooks/rules'
import { parseCommands } from '../hooks/shell'

const refuses = (command: string, reason: RegExp): void => {
  const found = findViolations(command)
  expect(found.some(r => reason.test(r))).toBe(true)
}
const allows = (command: string): void => {
  expect(findViolations(command)).toEqual([])
}

describe('parseCommands', () => {
  test('splits pipelines, lists and substitutions into simple commands', () => {
    expect(parseCommands('a x | b y && c "$(d z)" ; e `f`')).toEqual([
      ['a', 'x'],
      ['b', 'y'],
      ['d', 'z'],
      ['c', '\u0000'],
      ['f'],
      ['e', '\u0000'],
    ])
  })

  test('drops assignments, redirections and heredoc bodies', () => {
    expect(parseCommands("FOO=1 cmd >out 2>&1 <<'EOF'\nsed inside body\nEOF\nnext")).toEqual([['cmd'], ['next']])
  })

  test('drops comments', () => {
    expect(parseCommands('ls # then sed it')).toEqual([['ls']])
  })
})

describe('sed and awk', () => {
  test('refuses them as a program, wherever it runs', () => {
    for (const command of [
      "sed -i 's/a/b/' f",
      "cat f | awk '{print $1}'",
      '/usr/bin/sed -n 1p f',
      'gsed -i s/a/b/ f',
      'gawk 1 f',
      "find . -name '*.txt' -exec sed -i s/a/b/ {} \\;",
      'rg -l foo | xargs -n1 sed -i s/a/b/',
      "bash -lc 'sed -n 1p f'",
      'echo "$(sed -n 1p f)"',
      'sudo -u root sed -n 1p f',
      'env LC_ALL=C sed -n 1p f',
      "nix develop --command bash -c 'sed -n 1p f'",
      'while read l; do sed -n 1p "$l"; done < list',
    ]) {
      refuses(command, /'(sed|awk)' is prohibited/)
    }
  })

  test('allows the words as arguments, in quotes or in a heredoc', () => {
    allows('rg "\\bsed\\b" src')
    allows('git commit -m "replace sed with perl"')
    allows("git commit -F - <<'EOF'\nUse perl, not sed or awk.\nEOF")
    allows('git commit -m "$(cat <<\'EOF\'\nStop using awk here.\nEOF\n)"')
    allows('ls sed.txt awk/')
    allows('command -v sed')
  })
})

describe('force push', () => {
  test('refuses every spelling of a force push', () => {
    for (const command of [
      'git push -f',
      'git push --force origin main',
      'git push --force-with-lease',
      'git push --force-with-lease=main:abc123',
      'git push -uf origin main',
      'git push origin +main',
      'git -C repo push -f',
    ]) {
      refuses(command, /Force push/)
    }
  })

  test('allows an ordinary push, and a branch whose name ends in -f', () => {
    allows('git push -u origin feature-f')
    allows('git push origin main')
    allows('git push -o ci.skip origin main')
  })
})

describe('bulk git add and commit -a', () => {
  test('refuses adding everything', () => {
    for (const command of ['git add .', 'git add -A', 'git add --all', 'git add -u', 'git add ./', 'git add :/', 'git add -- .']) {
      refuses(command, /Do not git-add all files/)
    }
  })

  test('refuses committing with -a', () => {
    for (const command of ['git commit -a -m msg', 'git commit -am msg', 'git commit --all -m msg']) {
      refuses(command, /Do not commit with -a/)
    }
  })

  test('allows naming the files', () => {
    allows('git add src/a.ts README.md')
    allows('git add -p src/a.ts')
    allows('git commit -m "add all the things"')
    allows('git commit -ma')
  })
})

describe('git worktree and git wt', () => {
  test('sends git worktree to git wt, except for list', () => {
    refuses('git worktree add ../x', /Use 'git wt'/)
    allows('git worktree list --porcelain')
  })

  test('refuses words git-wt would take as a worktree name', () => {
    for (const command of ['git wt list', 'git wt remove foo', 'git wt add foo', 'git-wt rm foo']) {
      refuses(command, /Unknown 'git wt' subcommand/)
    }
  })

  test('refuses a slash in the name being created or renamed to', () => {
    refuses('git wt feat/login', /must NOT contain '\/'/)
    refuses('git wt -b feat/login login', /must NOT contain '\/'/)
    refuses('git wt -m old feat/new', /must NOT contain '\/'/)
  })

  test('allows a slash in a start-point, a path or a deletion', () => {
    allows('git wt feat-login origin/main')
    allows('git wt ../repo-wt/feat-login')
    allows('git wt -d feat/old')
    allows('git wt feat-login && cd ../repo-wt/feat-login')
    allows('git wt')
  })
})

test('lists every rule a command line breaks', () => {
  expect(findViolations("git add . && sed -i s/a/b/ f && awk 1 f").length).toBe(3)
})

test('a refused Bash call never reaches the tool', async ($, on) => {
  const ran: string[] = []
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') ran.push(e.command)
    return { result: {} as never }
  })

  const refused = await $.tool.call({ tool: 'Bash', command: 'sed -n 1p f' })
  const passed = await $.tool.call({ tool: 'Bash', command: 'perl -ne "print if $. == 1" f' })

  expect(refused.deny).toMatch(/'sed' is prohibited/)
  expect(passed.deny).toBeUndefined()
  expect(ran).toEqual(['perl -ne "print if $. == 1" f'])
})

test('a Monitor command is checked too', async ($, on) => {
  on('tool.call', () => ({ result: {} as never }))
  const refused = await $.tool.call({ tool: 'Monitor', command: 'tail -f log | awk 1', description: 'log', timeout_ms: 1000 })
  expect(refused.deny).toMatch(/'awk' is prohibited/)
})
