import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const BAND = {
  plugin: 'status-band',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

const STATUS_LINE = {
  plugin: 'status-band',
  component: 'StatusLine',
  surface: 'terminal',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 120 },
} as const

const NOW = Date.parse('2026-11-30T00:00:00Z')

/** Stands for the engine beneath the mod. */
function engine(on: On, branch = 'main', root = '/repo'): void {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('settings.read', () => ({ value: { effortLevel: 'xhigh' } }))
  on('session.model', () => ({ value: 'claude-opus-5-5[1m]' }))
  on('session.cwd', () => ({ value: root }))
  on('session.usage', () => ({
    value: {
      startedAt: NOW,
      context: { window: 1_000_000, tokens: 230_000, percent: 23 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 55, resetsAt: '2026-11-30T03:52:00Z' },
        { kind: 'seven_day', percentUsed: 3, resetsAt: '2026-12-06T00:00:00Z' },
      ],
    },
  }))
  on('vcs.detect', () => ({ vcs: 'git', root, mainRoot: '/repo', revision: 'abc', branch, defaultBranch: 'main', remote: null }))
  mock.clock(on, { now: NOW })
}

test('the terminal status line shows the model, context, limits and branch', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount(STATUS_LINE)
  expect(await ui.find({ type: 'Text', text: /Opus 5\.5/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /xhigh/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /23%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /5h .*55%/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\(3h52m\)/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\(6d0h\)/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /main/ })).toBeDefined()
  await ui.unmount()
})

test('a statusLine command keeps its output under the band', async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>from the command</Text>
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...STATUS_LINE, props: { ...STATUS_LINE.props, text: 'from the command' } })
  expect(await ui.find({ type: 'Text', text: /Opus 5\.5/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'from the command' })).toBeDefined()
  await ui.unmount()
})

test('the apps draw meters, with text that follows the theme', async ($, on) => {
  engine(on)
  await $.session.start({ cwd: '/repo', surface: 'desktop', isInteractive: true })

  for (const surface of ['desktop', 'mobile', 'vscode'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect(await ui.find({ type: 'Text', text: 'Opus 5.5' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: 'xhigh' }))?.props.color).toBe('merged')
    expect((await ui.find({ type: 'Text', text: '23%' }))?.props.color).toBe('success')
    expect((await ui.find({ type: 'Text', text: '55%' }))?.props.color).toBe('warning')
    expect(await ui.find({ type: 'Text', text: '3h52m' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '6d0h' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'main' })).toBeDefined()

    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs.map(s => s.props.alt)).toEqual(['effort xhigh', 'Context 23% used', '5h 55% used', '7d 3% used', 'branch'])
    await ui.unmount()
  }
})

test('a linked worktree is named beside its branch', async ($, on) => {
  engine(on, 'feat-x', '/repo-wt/wt-x')
  await $.session.start({ cwd: '/repo-wt/wt-x', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /wt-x/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /feat-x/ })).toBeDefined()
  await ui.unmount()
})

test('the terminal leaves the band above the prompt to the engine', async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

test('a survey keeps the band', async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, hasSurvey: true } })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})
