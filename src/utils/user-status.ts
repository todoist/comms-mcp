import type { UserStatus } from '@todoist/comms-sdk'
import type { UserInfoOutput } from './output-schemas.js'

type StatusOutput = NonNullable<UserInfoOutput['status']>

// Comms sends RFC 3339, but an end that fails to parse is still worth showing, so it is reported as
// sent. A set never gets this far with one: it fails the comparison with the end it asked for.
function normaliseActiveUntil(activeUntil: string): string {
    const parsed = new Date(activeUntil)
    return Number.isNaN(parsed.getTime()) ? activeUntil : parsed.toISOString()
}

function toStatusOutput(status: UserStatus): StatusOutput {
    const activeUntil = status.activeUntil ? normaliseActiveUntil(status.activeUntil) : undefined
    return {
        ...(status.message ? { message: status.message } : {}),
        ...(status.emoji ? { emoji: status.emoji } : {}),
        ...(activeUntil ? { activeUntil } : {}),
        pauseNotifications: Boolean(status.effects?.pauseNotifications),
        pauseActivity: Boolean(status.effects?.pauseActivity),
    }
}

export { normaliseActiveUntil, toStatusOutput }
