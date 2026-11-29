import type { Register } from 'claude-code'

import { findViolations } from './rules'

export const register: Register = on => {
  on('tool.call', { tool: ['Bash', 'Monitor'] }, ($, e, next) => {
    const command = e.tool === 'Bash' || e.tool === 'Monitor' ? e.command : undefined
    if (command === undefined) return next(e)

    const reasons = findViolations(command)
    if (reasons.length === 0) return next(e)
    return { deny: reasons.length === 1 ? reasons[0]! : reasons.map(r => `- ${r}`).join('\n') }
  })
    // A guard hook that throws is skipped and the call runs; refuse instead.
    .catch(($, e, next) =>
      next.called
        ? next(e)
        : { deny: `${$.plugin.name} could not check this command, so it was not run. Tell the user, who can disable the mod to work around it.` },
    )
}
