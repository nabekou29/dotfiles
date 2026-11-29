// Drawings for the desktop band. An Svg takes raw colors only, so these are
// mid-tones meant to serve both the light and the dark mode.

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type Tone = 'success' | 'warning' | 'error'
export const toneOf = (percent: number): Tone => (percent >= 80 ? 'error' : percent >= 50 ? 'warning' : 'success')
export const SVG_TONE: Record<Tone, string> = { success: '#4f9d69', warning: '#d39b33', error: '#d9534f' }
const SVG_TRACK = '#8b8f9945'
const SVG_ICON = '#8b8f99'

const svg = (width: number, height: number, body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`

/** A rounded meter: the track, and the used share over it. */
export function meterSvg(percent: number, color: string, width: number): string {
  const height = 6
  const used = (Math.max(0, Math.min(100, percent)) / 100) * width
  const fill = used > 0 ? `<rect width="${Math.max(used, height).toFixed(1)}" height="${height}" rx="3" fill="${color}"/>` : ''
  return svg(width, height, `<rect width="${width}" height="${height}" rx="3" fill="${SVG_TRACK}"/>${fill}`)
}

/** Five rising bars, lit up to the effort level, as a signal meter is. */
export function effortSvg(level: number, color: string): string {
  const bars = EFFORT_LEVELS.map((_, i) => {
    const height = 4 + i * 2
    return `<rect x="${i * 3.5}" y="${12 - height}" width="2.4" height="${height}" rx="1" fill="${i < level ? color : SVG_TRACK}"/>`
  })
  return svg(17, 12, bars.join(''))
}

export const BRANCH_SVG = svg(
  12,
  12,
  `<g fill="none" stroke="${SVG_ICON}" stroke-width="1.3" stroke-linecap="round"><circle cx="3" cy="2.6" r="1.5"/><circle cx="3" cy="9.4" r="1.5"/><circle cx="9" cy="3.8" r="1.5"/><path d="M3 4.1v3.8M9 5.3c0 2.4-6 1.6-6 2.6"/></g>`,
)
export const WORKTREE_SVG = svg(
  12,
  12,
  `<path d="M1.5 3.2c0-.6.4-1 1-1h2.4l1.2 1.3h3.4c.6 0 1 .4 1 1v4.8c0 .6-.4 1-1 1h-7c-.6 0-1-.4-1-1z" fill="none" stroke="${SVG_ICON}" stroke-width="1.2" stroke-linejoin="round"/>`,
)
