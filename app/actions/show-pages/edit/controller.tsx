import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { sections } from '../../../data/browse.ts'
import { collections, showSections } from '../../../data/tables.ts'
import type { Collection, Image, ShowSection } from '../../../data/tables.ts'
import { listImages } from '../../../data/images.ts'
import { saveImageChanges } from '../../../media/images.ts'
import { routes } from '../../../routes.ts'
import { ImageFields } from '../../../ui/images.tsx'
import { GenreFields, genresFromForm } from '../../../ui/genre-fields.tsx'
import { allGenres, hasGenresByHand, loadExtras, setGenresByHand } from '../../../data/extras.ts'
import { parseYear } from '../../../ui/parse.ts'
import { Document } from '../../document.tsx'
import { SubmitButton } from '../../../ui/public/submit-button.tsx'

interface GenreData {
  all: string[]
  current: string[]
  byHand: boolean
}

async function loadGenres(db: Parameters<typeof allGenres>[0], showId: string): Promise<GenreData> {
  let owner = { collectionId: showId }
  return { all: await allGenres(db), current: (await loadExtras(db, owner)).genres, byHand: await hasGenresByHand(db, owner) }
}

function ShowEditPage(handle: Handle<{ show: Collection; images: Image[]; genres: GenreData; errors?: string[]; form?: FormData }>) {
  return () => {
    let { show, images, genres, errors = [], form } = handle.props
    let section = show.section ?? 'shows'
    let typed = (name: string, stored: string) => {
      let value = form?.get(name)
      return typeof value === 'string' ? value : stored
    }
    let chosenSection = typed('section', section)
    let showHref = routes.showPages.show.href({ showId: show.id })
    let editHref = routes.showPages.edit.index.href({ showId: show.id })

    return (
      <Document title={`Edit ${show.title}`} nav={section} crumbs={[sections[section], { label: show.title, href: showHref }, { label: 'Edit' }]}>
        <div class="page-head">
          <div>
            <span class="eyebrow">Edit show</span>
            <h1>{show.title}</h1>
          </div>
          <a href={routes.showPages.online.index.href({ showId: show.id })} class="button quiet">
            Find online
          </a>
        </div>
        {errors.length > 0 && (
          <ul class="error notice">
            {errors.map((error) => (
              <li>{error}</li>
            ))}
          </ul>
        )}
        <form method="post" action={editHref} enctype="multipart/form-data">
          <section class="form-card">
          <h2>Details</h2>
          <p>
            <label class="field">
              Title
              <input name="title" size={60} defaultValue={typed('title', show.title)} required />
            </label>
          </p>
          <p>
            <label class="field">
              <span>
                Year <span class="muted">(e.g. the year it started)</span>
              </span>
              <input name="year" size={4} inputMode="numeric" defaultValue={typed('year', show.year === null ? '' : String(show.year))} />
            </label>
          </p>
          <p>
            <label class="field">
              Listed under
              <select name="section">
                {showSections.map((key) => (
                  <option value={key} selected={chosenSection === key}>
                    {sections[key].label}
                  </option>
                ))}
              </select>
            </label>
          </p>
          <p>
            <label class="field">
              Description
              <textarea name="description" rows={5} cols={80} defaultValue={typed('description', show.description ?? '')}></textarea>
            </label>
          </p>
          <p class="muted">Episodes are added and numbered on each episode's edit page, or in bulk in Manage › New files.</p>
          </section>
          <GenreFields all={genres.all} current={genres.current} byHand={genres.byHand} form={form} />
          <ImageFields images={images} form={form} />
          <div class="sticky-bar">
            <a href={showHref} class="button quiet">
              Cancel
            </a>
            <SubmitButton label="Save changes" pending="Saving…" class="primary" />
          </div>
        </form>
      </Document>
    )
  }
}

export default createController(routes.showPages.edit, {
  actions: {
    async index(context) {
      let show = await context.db.find(collections, context.params.showId)
      if (!show || show.type !== 'show') return new Response('Show not found', { status: 404 })
      return context.render(
        <ShowEditPage show={show} images={await listImages(context.db, { collectionId: show.id })} genres={await loadGenres(context.db, show.id)} />,
      )
    },

    async action(context) {
      let show = await context.db.find(collections, context.params.showId)
      if (!show || show.type !== 'show') return new Response('Show not found', { status: 404 })
      let form = context.formData
      let title = String(form.get('title') ?? '').trim()
      let yearText = String(form.get('year') ?? '')
      let year = parseYear(yearText)
      let section = String(form.get('section') ?? '') as ShowSection
      let description = String(form.get('description') ?? '').trim()

      let errors: string[] = []
      if (!title) errors.push('Enter a title.')
      if (year === undefined) errors.push(`"${yearText}" is not a valid year.`)
      if (!showSections.includes(section)) errors.push('Choose where the show is listed.')
      if (errors.length === 0) errors = await saveImageChanges(context.db, { collectionId: show.id }, form)
      if (errors.length > 0) {
        let images = await listImages(context.db, { collectionId: show.id })
        return context.render(<ShowEditPage show={show} images={images} genres={await loadGenres(context.db, show.id)} errors={errors} form={form} />, {
          status: 400,
        })
      }

      await context.db.update(collections, show.id, { title, year: year ?? null, section, description: description || null })
      let genres = genresFromForm(form)
      if (genres) await setGenresByHand(context.db, { collectionId: show.id }, genres)
      return redirect(routes.showPages.show.href({ showId: show.id }), 303)
    },
  },
})
