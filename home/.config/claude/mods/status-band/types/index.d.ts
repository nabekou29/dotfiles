export type StatusRateLimit = { kind: string; percentUsed: number; resetsAt?: string }

export type StatusUsage = {
  contextPercent?: number
  rateLimits: StatusRateLimit[]
}

export type StatusGit = { branch: string | null; worktree: string | null }

declare module 'claude-code' {
  interface PluginState {
    'status-band': {
      model: string | null
      /** The level the main loop's last request carried. */
      effort: string | null
      usage: StatusUsage | null
      git: StatusGit | null
      /** The time of the last minute tick, so reset countdowns redraw. */
      now: number
    }
  }
}
