import { createCookie } from 'remix/cookie'
import { createContextKey } from 'remix/router'
import type { Database } from 'remix/data-table'
import type { Middleware } from 'remix/router'

import { db } from '../data/db.ts'
import { users } from '../data/tables.ts'
import type { User } from '../data/tables.ts'

// No passwords: the active user is just remembered per browser in a cookie. "Switch user" changes it.
export const userCookie = createCookie('tms_user', {
  path: '/',
  sameSite: 'lax',
  httpOnly: true,
  maxAge: 60 * 60 * 24 * 365 * 10,
})

export const userContext = createContextKey<User | null>()

export async function currentUser(database: Database, cookieHeader: string | null): Promise<User | null> {
  let id = await userCookie.parse(cookieHeader)
  if (typeof id !== 'string' || !id) return null
  return database.find(users, id)
}

export function loadUser(): Middleware<{ key: typeof userContext; value: User | null; property: 'user' }> {
  return async (context, next) => {
    context.set(userContext, await currentUser(db, context.request.headers.get('Cookie')), { property: 'user' })
    return next()
  }
}
