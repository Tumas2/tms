import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { users } from '../../data/tables.ts'
import type { User } from '../../data/tables.ts'
import { ulid } from '../../data/ulid.ts'
import { safeReturnTo } from '../../data/items.ts'
import { userCookie } from '../../middleware/user.ts'
import { routes } from '../../routes.ts'
import { initials } from '../../ui/cards.tsx'
import { formKey } from '../../ui/format.ts'
import { Icon, tileColour } from '../../ui/public/icons.tsx'
import { AUDIO_LANGUAGES, DEFAULT_AUDIO_LANGUAGE } from '../../ui/public/languages.ts'
import { Document } from '../document.tsx'

function UsersPage(handle: Handle<{ list: User[]; current: User | null; error?: string; name?: string; saved?: boolean }>) {
  return () => {
    let { list, current, error, name, saved } = handle.props
    return (
      <Document title="Who's watching?" nav="users">
        <div class="people-page">
          <div style="text-align: center">
            <h1>Who's watching?</h1>
            <p class="muted">Progress, Up next and Continue are kept per person.</p>
          </div>

          <div class="people">
            {list.map((user) => (
              <form key={user.id} method="post" data-rmx-reset-scroll="false" action={routes.users.switch.href({ userId: user.id })}>
                <input type="hidden" name="return_to" value={routes.users.index.href()} />
                <button type="submit" class={current?.id === user.id ? 'person current' : 'person'} aria-current={current?.id === user.id ? 'true' : undefined}>
                  <span class="person-tile" style={`background: ${tileColour(user.name)}`}>
                    {initials(user.name).slice(0, 1)}
                  </span>
                  {user.name}
                  <span class="person-note">{current?.id === user.id ? 'on this device now' : '\u00a0'}</span>
                </button>
              </form>
            ))}
            <details class="person-add" open={error !== undefined || list.length === 0}>
              <summary class="person">
                <span class="person-tile add">
                  <Icon name="plus" size={40} />
                </span>
                Add a person
                <span class="person-note">{'\u00a0'}</span>
              </summary>
              <form method="post" data-rmx-key={formKey(list.length)} action={routes.users.create.href()} class="inline-form">
                <label class="visually-hidden" for="person-name">
                  Name
                </label>
                <input id="person-name" name="name" defaultValue={name ?? ''} placeholder="Name" required />
                <button type="submit" class="primary">
                  Add
                </button>
              </form>
              {error && <p class="error">{error}</p>}
            </details>
          </div>

          {current && (
            <div class="person-language">
              <form method="post" data-rmx-reset-scroll="false" action={routes.users.language.href({ userId: current.id })} class="inline-form">
                <label for="audio-language">{current.name}'s audio language</label>
                <select id="audio-language" name="language">
                  {AUDIO_LANGUAGES.map((language) => (
                    <option key={language.code} value={language.code} selected={(current.audio_language ?? DEFAULT_AUDIO_LANGUAGE) === language.code}>
                      {language.name}
                    </option>
                  ))}
                </select>
                <button type="submit">Save</button>
                {saved && <span class="muted">Saved.</span>}
              </form>
              <p class="muted">Videos start in this language when they have it. Otherwise they start as the file says.</p>
            </div>
          )}

          <p class="muted" style="text-align: center; max-width: 52ch">
            No passwords: your choice is remembered on this device until someone switches.
            {!current && ' Watch progress isn\'t saved until you pick someone.'}
          </p>
        </div>
      </Document>
    )
  }
}

export default createController(routes.users, {
  actions: {
    async index(context) {
      let list = await context.db.findMany(users, { orderBy: ['name', 'asc'] })
      return context.render(<UsersPage list={list} current={context.user} saved={context.url.searchParams.has('saved')} />)
    },

    async create(context) {
      let name = String(context.formData.get('name') ?? '').trim()
      let list = await context.db.findMany(users, { orderBy: ['name', 'asc'] })
      let error = !name
        ? 'Enter a name.'
        : list.some((user) => user.name.toLowerCase() === name.toLowerCase())
          ? 'That name is already taken.'
          : null
      if (error) {
        return context.render(<UsersPage list={list} current={context.user} error={error} name={name} />, { status: 400 })
      }
      let id = ulid()
      await context.db.create(users, { id, name, created_at: Date.now() })
      // A new user becomes the active one in this browser.
      return redirect(routes.users.index.href(), {
        status: 303,
        headers: { 'Set-Cookie': await userCookie.serialize(id) },
      })
    },

    async language(context) {
      let user = await context.db.find(users, context.params.userId)
      if (!user) return new Response('User not found', { status: 404 })
      let code = String(context.formData.get('language') ?? '')
      if (!AUDIO_LANGUAGES.some((language) => language.code === code)) return new Response('Unknown language', { status: 400 })
      await context.db.update(users, user.id, { audio_language: code })
      return redirect(`${routes.users.index.href()}?saved=language`, 303)
    },

    async switch(context) {
      let user = await context.db.find(users, context.params.userId)
      if (!user) return new Response('User not found', { status: 404 })
      let target = safeReturnTo(context.formData.get('return_to'), routes.users.index.href())
      return redirect(target, { status: 303, headers: { 'Set-Cookie': await userCookie.serialize(user.id) } })
    },
  },
})
