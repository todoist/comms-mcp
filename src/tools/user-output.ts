import type { User } from '@todoist/comms-sdk'
import type { UserInfoOutput } from '../utils/output-schemas.js'
import { toStatusOutput } from '../utils/user-status.js'

type UserInfoStructured = Record<string, unknown> & UserInfoOutput

/** The user-info result for a user, shared with update-user-info so both report the same way. */
function buildUserInfoResult(user: User): { structuredContent: UserInfoStructured } {
    const status = user.status ? toStatusOutput(user.status) : undefined

    const structuredContent: UserInfoStructured = {
        type: 'user_info',
        userId: user.id,
        name: user.fullName,
        shortName: user.shortName,
        email: user.email,
        timezone: user.timezone,
        lang: user.lang,
        ...(status ? { status } : {}),
    }

    return { structuredContent }
}

export { buildUserInfoResult, type UserInfoStructured }
