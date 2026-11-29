import { atom, read, update } from 'claude-code'
import type { Elements, EngineInterface, Register, RenderChildren, ThemeKey } from 'claude-code'

import type { StatusGit, StatusRateLimit, StatusUsage } from '../types'
import { BRANCH_SVG, EFFORT_LEVELS, SVG_TONE, WORKTREE_SVG, effortSvg, meterSvg, toneOf } from './svg'

const modelAtom = atom({ plugin: 'status-band', key: 'model' } as const, null)
const effortAtom = atom({ plugin: 'status-band', key: 'effort' } as const, null)
const usageAtom = atom({ plugin: 'status-band', key: 'usage' } as const, null)
const gitAtom = atom({ plugin: 'status-band', key: 'git' } as const, null)
const nowAtom = atom({ plugin: 'status-band', key: 'now' } as const, 0)

type Band = {
  model: string | null
  effort: string | null
  usage: StatusUsage | null
  git: StatusGit | null
  now: number
}

// Nerd Font glyphs, drawn on the terminal only.
const ICON = {
  model: '\u{F06A9}',
  context: '\u{F035B}',
  rate: '\uF0E7',
  branch: '\u{F062C}',
  worktree: '\u{F0808}',
  effortSlow: '\u{F0F86}',
  effortMedium: '\u{F0F85}',
  effortFull: '\u{F04C5}',
}
const BAR = { fullLeft: '\uEE03', fullMid: '\uEE04', fullRight: '\uEE05', emptyLeft: '\uEE00', emptyMid: '\uEE01', emptyRight: '\uEE02' }

// The ANSI palette of WezTerm's "Iceberg (Gogh)" scheme, written out: a mod's
// color is a theme key, a name or hex, and the terminal draws a name as a fixed
// RGB color, not the terminal palette's.
const PALETTE = {
  red: '#e27878',
  green: '#b4be82',
  yellow: '#e2a478',
  blue: '#84a0c6',
  magenta: '#a093c7',
  cyan: '#89b8c2',
  brightMagenta: '#ada0d3',
  // Bright black, for muted text.
  faint: '#6b7089',
}

const EFFORT: Record<string, { color: string; icon: string }> = {
  low: { color: PALETTE.cyan, icon: ICON.effortSlow },
  medium: { color: PALETTE.green, icon: ICON.effortMedium },
  high: { color: PALETTE.yellow, icon: ICON.effortFull },
  xhigh: { color: PALETTE.magenta, icon: ICON.effortFull },
  max: { color: PALETTE.red, icon: ICON.effortFull },
}

const levelColor = (percent: number): string => (percent >= 80 ? PALETTE.red : percent >= 50 ? PALETTE.yellow : PALETTE.green)

// The apps: text takes theme keys, which follow the app's light and dark mode.
const APP_EFFORT: Record<string, { key: ThemeKey; hex: string }> = {
  low: { key: 'suggestion', hex: '#5a8dd6' },
  medium: { key: 'success', hex: SVG_TONE.success },
  high: { key: 'warning', hex: SVG_TONE.warning },
  xhigh: { key: 'merged', hex: '#9b6fcf' },
  max: { key: 'error', hex: SVG_TONE.error },
}

function bar(percent: number, segments = 10): string {
  const filled = Math.max(0, Math.min(segments, Math.floor((percent * segments) / 100)))
  let out = ''
  for (let i = 0; i < segments; i++) {
    const isFull = i < filled
    if (i === 0) out += isFull ? BAR.fullLeft : BAR.emptyLeft
    else if (i === segments - 1) out += isFull ? BAR.fullRight : BAR.emptyRight
    else out += isFull ? BAR.fullMid : BAR.emptyMid
  }
  return out
}

/** `claude-opus-5-5[1m]` → `Opus 5.5`; anything else as it is. */
function modelLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id)
  if (m === null) return id
  const family = m[1]!
  return `${family[0]!.toUpperCase()}${family.slice(1)} ${m[2]}.${m[3]}`
}

const RATE_LABEL: Record<string, string> = { five_hour: '5h', seven_day: '7d' }

function resetLabel(limit: StatusRateLimit, now: number): string | undefined {
  if (limit.resetsAt === undefined || now === 0) return undefined
  const left = Math.max(0, Date.parse(limit.resetsAt) - now) / 1000
  if (Number.isNaN(left)) return undefined
  if (limit.kind === 'seven_day') return `${Math.floor(left / 86400)}d${Math.floor((left % 86400) / 3600)}h`
  return `${Math.floor(left / 3600)}h${Math.floor((left % 3600) / 60)}m`
}

async function refreshModel($: EngineInterface): Promise<void> {
  const model = await $.session.model()
  await update($, modelAtom, () => model)
}

async function refreshUsage($: EngineInterface, usage?: { context: { percent?: number }; rateLimits: readonly StatusRateLimit[] }): Promise<void> {
  const { context, rateLimits } = usage ?? (await $.session.usage())
  const next: StatusUsage = {
    ...(context.percent !== undefined && { contextPercent: context.percent }),
    rateLimits: rateLimits.map(({ kind, percentUsed, resetsAt }) => ({ kind, percentUsed, ...(resetsAt !== undefined && { resetsAt }) })),
  }
  await update($, usageAtom, () => next)
}

async function refreshGit($: EngineInterface): Promise<void> {
  const copy = await $.vcs.detect({ path: await $.session.cwd() }).catch(() => null)
  const git: StatusGit | null =
    copy === null
      ? null
      : {
          branch: copy.branch,
          // A linked worktree's root differs from the repository's main one.
          worktree: copy.mainRoot !== null && copy.mainRoot !== copy.root ? copy.root.slice(copy.root.lastIndexOf('/') + 1) : null,
        }
  await update($, gitAtom, () => git)
}

async function tick($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  await update($, nowAtom, () => now)
}

/** The terminal's band, in Nerd Font glyphs. */
function drawTerminal({ Box, Text }: Pick<Elements['terminal'], 'Box' | 'Text'>, band: Band) {
  const { model, effort, usage, git, now } = band
  const icon = (glyph: string): string => `${glyph} `
  const segments = []

  if (model !== null) {
    const style = (effort !== null && EFFORT[effort]) || { color: PALETTE.faint, icon: ICON.effortMedium }
    segments.push(
      <Text>
        <Text color={PALETTE.brightMagenta} bold>
          {icon(ICON.model)}
          {modelLabel(model)}
        </Text>{' '}
        <Text color={style.color}>
          {icon(style.icon)}
          {effort ?? 'auto'}
        </Text>
      </Text>,
    )
  }

  const contextPercent = usage?.contextPercent
  if (contextPercent !== undefined) {
    segments.push(
      <Text color={levelColor(contextPercent)}>
        {icon(ICON.context)}
        {bar(contextPercent)}{' '}
        {Math.floor(contextPercent)}%
      </Text>,
    )
  }

  const limits = usage?.rateLimits ?? []
  if (limits.length > 0) {
    segments.push(
      <Text>
        {icon(ICON.rate)}
        {limits.map((limit, i) => {
          const reset = resetLabel(limit, now)
          return (
            <Text>
              {i > 0 ? ' ' : ''}
              <Text color={levelColor(limit.percentUsed)}>
                {RATE_LABEL[limit.kind] ?? limit.kind} {bar(limit.percentUsed)}{' '}
                {Math.floor(limit.percentUsed)}%
              </Text>
              {reset !== undefined ? <Text color={PALETTE.faint}> ({reset})</Text> : ''}
            </Text>
          )
        })}
      </Text>,
    )
  }

  if (git?.branch != null || git?.worktree != null) {
    segments.push(
      <Text>
        {git.worktree !== null && git.worktree !== git.branch ? (
          <Text color={PALETTE.cyan}>
            {icon(ICON.worktree)}
            {git.worktree}{' '}
          </Text>
        ) : git.worktree !== null ? (
          <Text color={PALETTE.cyan}>{icon(ICON.worktree)}</Text>
        ) : (
          ''
        )}
        <Text color={PALETTE.blue}>
          {icon(ICON.branch)}
          {git.branch ?? 'detached'}
        </Text>
      </Text>,
    )
  }

  if (segments.length === 0) return null
  return (
    <Box flexWrap="wrap" columnGap={3}>
      {segments}
    </Box>
  )
}

/** The apps' band (desktop, phones, VS Code): small type, drawn meters and icons in place of glyphs. */
function drawGraphical({ Box, Text, Svg }: Pick<Elements['desktop'], 'Box' | 'Text' | 'Svg'>, band: Band) {
  const { model, effort, usage, git, now } = band
  const groups = []
  const group = (children: RenderChildren[]) => (
    <Box flexDirection="row" alignItems="center" columnGap="xs">
      {children}
    </Box>
  )
  const meter = (label: string, percent: number, width: number, reset?: string) => {
    const tone = toneOf(percent)
    const parts = [
      <Text size="caption" color="subtle">
        {label}
      </Text>,
      <Svg source={meterSvg(percent, SVG_TONE[tone], width)} alt={`${label} ${Math.floor(percent)}% used`} width={width} height={6} />,
      <Text size="footnote" color={tone} weight="medium" tabular>
        {Math.floor(percent)}%
      </Text>,
    ]
    if (reset !== undefined) {
      parts.push(
        <Text size="caption" color="subtle" tabular>
          {reset}
        </Text>,
      )
    }
    return group(parts)
  }

  if (model !== null) {
    const parts = [
      <Text size="footnote" color="claude">
        ✦
      </Text>,
      <Text size="footnote" weight="semibold">
        {modelLabel(model)}
      </Text>,
    ]
    const style = effort !== null ? APP_EFFORT[effort] : undefined
    const level = effort !== null ? EFFORT_LEVELS.indexOf(effort as (typeof EFFORT_LEVELS)[number]) + 1 : 0
    if (style !== undefined && level > 0) {
      parts.push(<Svg source={effortSvg(level, style.hex)} alt={`effort ${effort}`} width={17} height={12} />)
    }
    parts.push(
      <Text size="caption" color={style?.key ?? 'subtle'}>
        {effort ?? 'auto'}
      </Text>,
    )
    groups.push(group(parts))
  }

  if (usage?.contextPercent !== undefined) groups.push(meter('Context', usage.contextPercent, 64))

  for (const limit of usage?.rateLimits ?? []) {
    groups.push(meter(RATE_LABEL[limit.kind] ?? limit.kind, limit.percentUsed, 44, resetLabel(limit, now)))
  }

  if (git?.branch != null || git?.worktree != null) {
    const parts = [
      <Svg source={BRANCH_SVG} alt="branch" width={12} height={12} />,
      <Text size="footnote">{git.branch ?? 'detached'}</Text>,
    ]
    if (git.worktree !== null && git.worktree !== git.branch) {
      parts.push(
        <Svg source={WORKTREE_SVG} alt="worktree" width={12} height={12} />,
        <Text size="caption" color="subtle">
          {git.worktree}
        </Text>,
      )
    }
    groups.push(group(parts))
  }

  if (groups.length === 0) return null
  return (
    <Box flexDirection="row" flexWrap="wrap" alignItems="center" columnGap="xl" rowGap="xs">
      {groups}
    </Box>
  )
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const effort = await $.settings.read({ key: 'effortLevel' })
    await update($, effortAtom, () => (typeof effort === 'string' ? effort : null))
    await Promise.all([refreshModel($), refreshUsage($), refreshGit($), tick($)])
    // Reset countdowns move by the minute; a branch can change outside a turn.
    $.clock.every(60_000, () => {
      void tick($)
      void refreshGit($)
    })
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await refreshUsage($, e)
    return next(e)
  })

  // The effort the main loop's requests actually carry; the setting read at
  // start misses a change made later in the session.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined && e.effort !== undefined) {
      const effort = String(e.effort)
      await update($, effortAtom, () => effort)
    }
    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) await Promise.all([refreshModel($), refreshGit($)])
    return next(e)
  })

  // The terminal draws it under the prompt, in the status line's place.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    if (e.props.maxRows === 0) return next(e)
    const elements = $.ui.resolve(e)
    const { Box } = elements
    const [band, beneath] = await Promise.all([readBand($), next(e)])
    const tree = drawTerminal(elements, band)
    if (tree === null) return beneath
    // Keeps a statusLine command's output and other mods' rows under ours.
    return (
      <Box flexDirection="column">
        {tree}
        {beneath}
      </Box>
    )
  })

  // The apps raise no StatusLine, so they keep the band above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface === 'terminal' || e.props.hasSurvey) return next(e)
    return drawGraphical($.ui.resolve(e), await readBand($)) ?? next(e)
  })
}

async function readBand($: EngineInterface): Promise<Band> {
  const [model, effort, usage, git, now] = await Promise.all([
    read($, modelAtom),
    read($, effortAtom),
    read($, usageAtom),
    read($, gitAtom),
    read($, nowAtom),
  ])
  return { model, effort, usage, git, now }
}
