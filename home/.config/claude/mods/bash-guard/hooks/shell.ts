// Splits a shell command line into the simple commands it runs.
//
// This is not a shell. It reads just enough of the grammar to tell a program
// name apart from an argument: quotes, escapes, heredoc bodies, comments and
// redirection targets are not commands, while command substitutions, `bash -c`
// strings and wrappers such as `xargs` or `find -exec` are. Anything it cannot
// resolve (a `$VAR` as the program, a script file) is left as it is, so a rule
// built on it is a guard against mistakes, not a security boundary.

export type Argv = readonly string[]

// Stands in for text only known at run time ($VAR, $(...), `...`), so that a
// word built from it can never equal a program name.
const RUNTIME = '\u0000'

// Nesting cap for substitutions and `bash -c` strings inside one another.
const MAX_DEPTH = 8

export function parseCommands(source: string): Argv[] {
  const out: Argv[] = []
  new Lexer(source, out, 0).sequence(null)
  return out
}

export function commandName(word: string): string {
  return word.slice(word.lastIndexOf('/') + 1)
}

type Heredoc = { delimiter: string; stripTabs: boolean }

class Lexer {
  private i = 0
  private readonly heredocs: Heredoc[] = []

  constructor(
    private readonly s: string,
    private readonly out: Argv[],
    private readonly depth: number,
  ) {}

  /** Reads commands until `stop` (consumed) or the end of the input. */
  sequence(stop: ')' | '`' | null): void {
    const s = this.s
    let words: string[] = []
    let word: string | null = null
    // The next word is a redirection target or a here-string, not an argument.
    let isTarget = false

    const endWord = (): void => {
      if (word === null) return
      if (isTarget) isTarget = false
      else words.push(word)
      word = null
    }
    const endCommand = (): void => {
      endWord()
      isTarget = false
      if (words.length > 0) addCommand(words, this.out, this.depth)
      words = []
    }

    while (this.i < s.length) {
      const c = s[this.i]!
      if (stop !== null && c === stop) {
        this.i++
        endCommand()
        return
      }
      switch (c) {
        case ' ':
        case '\t':
          this.i++
          endWord()
          break
        case '\n':
          this.i++
          endCommand()
          this.readHeredocBodies()
          break
        case ';':
        case '|':
          this.i++
          endCommand()
          break
        case '&':
          if (s[this.i + 1] === '>') {
            // `&>file`, `&>>file`
            endWord()
            this.i += s[this.i + 2] === '>' ? 3 : 2
            isTarget = true
          } else {
            this.i++
            endCommand()
          }
          break
        case '<':
        case '>': {
          // Digits right before the operator name a file descriptor (`2>&1`).
          if (word !== null && /^\d+$/.test(word)) word = null
          endWord()
          const next = s[this.i + 1]
          if (next === '(') {
            // Process substitution: a command whose output is a file argument.
            this.i += 2
            this.nested(')')
            word = RUNTIME
          } else if (c === '<' && next === '<' && s[this.i + 2] === '<') {
            this.i += 3
            isTarget = true
          } else if (c === '<' && next === '<') {
            this.i += 2
            const stripTabs = s[this.i] === '-'
            if (stripTabs) this.i++
            this.heredocs.push({ delimiter: this.readDelimiter(), stripTabs })
          } else {
            this.i += next === '>' || next === '&' || next === '|' ? 2 : 1
            isTarget = true
          }
          break
        }
        case '(':
          if (word === null) {
            // A subshell or a `$(( ))`-less arithmetic group: read its commands.
            this.i++
            endCommand()
            this.nested(')')
          } else {
            // `name()` of a function definition, a zsh glob qualifier.
            word += c
            this.i++
          }
          break
        case ')':
          // Unmatched at this level, e.g. a `case` pattern.
          this.i++
          endCommand()
          break
        case '#':
          if (word === null) {
            while (this.i < s.length && s[this.i] !== '\n') this.i++
          } else {
            word += c
            this.i++
          }
          break
        case '\\':
          if (s[this.i + 1] === '\n') {
            this.i += 2
          } else {
            word = (word ?? '') + (s[this.i + 1] ?? '')
            this.i += 2
          }
          break
        case "'":
          word = (word ?? '') + this.singleQuoted()
          break
        case '"':
          word = (word ?? '') + this.doubleQuoted()
          break
        case '`':
          this.i++
          this.nested('`')
          word = (word ?? '') + RUNTIME
          break
        case '$':
          word = (word ?? '') + this.dollar()
          break
        default:
          word = (word ?? '') + c
          this.i++
      }
    }
    endCommand()
  }

  private nested(stop: ')' | '`'): void {
    if (this.depth >= MAX_DEPTH) {
      this.skipTo(stop)
      return
    }
    const inner = new Lexer(this.s, this.out, this.depth + 1)
    inner.i = this.i
    inner.heredocs.push(...this.heredocs)
    this.heredocs.length = 0
    inner.sequence(stop)
    this.i = inner.i
    this.heredocs.push(...inner.heredocs)
  }

  private skipTo(stop: string): void {
    while (this.i < this.s.length && this.s[this.i] !== stop) this.i++
    this.i++
  }

  private singleQuoted(): string {
    const end = this.s.indexOf("'", this.i + 1)
    const text = this.s.slice(this.i + 1, end === -1 ? undefined : end)
    this.i = end === -1 ? this.s.length : end + 1
    return text
  }

  private doubleQuoted(): string {
    const s = this.s
    let text = ''
    this.i++
    while (this.i < s.length && s[this.i] !== '"') {
      const c = s[this.i]!
      if (c === '\\') {
        const next = s[this.i + 1] ?? ''
        if (next === '\n') text += ''
        else if ('$`"\\'.includes(next)) text += next
        else text += c + next
        this.i += 2
      } else if (c === '$') {
        text += this.dollar()
      } else if (c === '`') {
        this.i++
        this.nested('`')
        text += RUNTIME
      } else {
        text += c
        this.i++
      }
    }
    this.i++
    return text
  }

  /** Reads what starts at a `$`, the index on the `$`. */
  private dollar(): string {
    const s = this.s
    const next = s[this.i + 1]
    if (next === '(' && s[this.i + 2] === '(') {
      this.i += 3
      this.skipBalanced('(', ')', 2)
      return RUNTIME
    }
    if (next === '(') {
      this.i += 2
      this.nested(')')
      return RUNTIME
    }
    if (next === '{') {
      this.i += 2
      this.skipBalanced('{', '}', 1)
      return RUNTIME
    }
    if (next === "'") {
      // ANSI-C quoting: only `\'` matters for finding the end.
      let text = ''
      this.i += 2
      while (this.i < s.length && s[this.i] !== "'") {
        if (s[this.i] === '\\') {
          text += s[this.i + 1] ?? ''
          this.i += 2
        } else {
          text += s[this.i]
          this.i++
        }
      }
      this.i++
      return text
    }
    if (next === '"') {
      this.i++
      return this.doubleQuoted()
    }
    const name = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(s.slice(this.i + 1))
    if (name === null) {
      this.i++
      return '$'
    }
    this.i += 1 + name[0].length
    return RUNTIME
  }

  private skipBalanced(open: string, close: string, depth: number): void {
    while (this.i < this.s.length && depth > 0) {
      const c = this.s[this.i]
      if (c === open) depth++
      else if (c === close) depth--
      this.i++
    }
  }

  /** The word after `<<`: quotes and escapes only mark the body as literal. */
  private readDelimiter(): string {
    const s = this.s
    while (s[this.i] === ' ' || s[this.i] === '\t') this.i++
    let text = ''
    while (this.i < s.length && !' \t\n;|&<>()'.includes(s[this.i]!)) {
      const c = s[this.i]!
      if (c === "'") text += this.singleQuoted()
      else if (c === '"') text += this.doubleQuoted()
      else if (c === '\\') {
        text += s[this.i + 1] ?? ''
        this.i += 2
      } else {
        text += c
        this.i++
      }
    }
    return text
  }

  private readHeredocBodies(): void {
    const s = this.s
    for (const { delimiter, stripTabs } of this.heredocs.splice(0)) {
      while (this.i < s.length) {
        const end = s.indexOf('\n', this.i)
        const line = s.slice(this.i, end === -1 ? undefined : end)
        this.i = end === -1 ? s.length : end + 1
        if ((stripTabs ? line.replace(/^\t+/, '') : line) === delimiter) break
      }
    }
  }
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/

// Words that may stand before a command without being one.
const LEADING_WORDS = new Set(['!', '{', '}', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', 'done', 'fi', 'esac', 'coproc'])

// Words that open a construct whose own words are not a command line.
const NOT_COMMANDS = new Set(['for', 'select', 'case', 'function', 'in'])

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish'])

function addCommand(words: readonly string[], out: Argv[], depth: number): void {
  let k = 0
  for (; k < words.length; k++) {
    const w = words[k]!
    if (LEADING_WORDS.has(w) || ASSIGNMENT.test(w)) continue
    if (w === 'time') {
      if (words[k + 1] === '-p') k++
      continue
    }
    break
  }
  const argv = words.slice(k)
  if (argv.length === 0 || NOT_COMMANDS.has(argv[0]!)) return
  out.push(argv)
  if (depth >= MAX_DEPTH) return

  const inner = innerCommand(argv)
  if (inner === undefined) return
  if (typeof inner === 'string') new Lexer(inner, out, depth + 1).sequence(null)
  else addCommand(inner, out, depth + 1)
}

/** What a wrapper runs: an argv, a command line to parse, or nothing. */
function innerCommand(argv: Argv): Argv | string | undefined {
  const name = commandName(argv[0]!)
  const rest = (from: number): Argv | undefined => (from < argv.length ? argv.slice(from) : undefined)

  switch (name) {
    case 'sudo':
    case 'doas':
      return rest(skipOptions(argv, 1, ['-u', '-g', '-h', '-p', '-C', '-D', '-r', '-t', '-U', '-T', '-R']))
    case 'command':
      if (argv.some(a => a === '-v' || a === '-V')) return undefined
      return rest(skipOptions(argv, 1, []))
    case 'builtin':
    case 'exec':
    case 'nohup':
    case 'noglob':
    case 'nocorrect':
      return rest(skipOptions(argv, 1, ['-a']))
    case 'nice':
      return rest(skipOptions(argv, 1, ['-n']))
    case 'caffeinate':
      return rest(skipOptions(argv, 1, ['-t', '-w']))
    case 'stdbuf':
      return rest(skipOptions(argv, 1, ['-i', '-o', '-e']))
    case 'timeout': {
      const at = skipOptions(argv, 1, ['-s', '-k', '--signal', '--kill-after'])
      return rest(at + 1)
    }
    case 'xargs':
      return rest(skipOptions(argv, 1, ['-I', '-L', '-n', '-P', '-s', '-d', '-E', '-a', '-J', '-R', '-S']))
    case 'watch': {
      const at = skipOptions(argv, 1, ['-n', '--interval', '-q', '--equexit'])
      return at < argv.length ? argv.slice(at).join(' ') : undefined
    }
    case 'env': {
      let i = 1
      while (i < argv.length) {
        const a = argv[i]!
        if (a === '-S' || a === '--split-string') return argv[i + 1]
        if (a.startsWith('-S')) return a.slice(2)
        if (a.startsWith('--split-string=')) return a.slice('--split-string='.length)
        if (a === '--') {
          i++
          break
        }
        if (a === '-u' || a === '-C' || a === '-P' || a === '--unset' || a === '--chdir') i += 2
        else if (a.startsWith('-') || ASSIGNMENT.test(a)) i++
        else break
      }
      return rest(i)
    }
    case 'eval':
      return argv.length > 1 ? argv.slice(1).join(' ') : undefined
    case 'find': {
      // Only the first -exec is followed.
      const at = argv.findIndex(a => a === '-exec' || a === '-execdir' || a === '-ok' || a === '-okdir')
      if (at === -1) return undefined
      const end = argv.findIndex((a, j) => j > at && (a === ';' || a === '+'))
      const inner = argv.slice(at + 1, end === -1 ? undefined : end)
      return inner.length > 0 ? inner : undefined
    }
    case 'mise':
      if (argv[1] === 'exec' || argv[1] === 'x') {
        const at = argv.indexOf('--')
        return at === -1 ? undefined : rest(at + 1)
      }
      return undefined
    case 'nix':
      if (argv[1] === 'develop' || argv[1] === 'shell') {
        const at = argv.findIndex(a => a === '--command' || a === '-c')
        return at === -1 ? undefined : rest(at + 1)
      }
      return undefined
    case 'direnv':
      return argv[1] === 'exec' ? rest(3) : undefined
  }

  if (SHELLS.has(name)) {
    // `bash -c 'line'`, `bash -lc 'line'`, `zsh -ec 'line'`
    const at = argv.findIndex((a, j) => j > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(a))
    return at === -1 ? undefined : argv[at + 1]
  }
  return undefined
}

/** The index of the first argument past the options; `withValue` take the next one. */
function skipOptions(argv: Argv, from: number, withValue: readonly string[]): number {
  let i = from
  while (i < argv.length) {
    const a = argv[i]!
    if (a === '--') return i + 1
    if (!a.startsWith('-') || a === '-') return i
    i += withValue.includes(a) ? 2 : 1
  }
  return i
}
