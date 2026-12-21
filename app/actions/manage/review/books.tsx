import type { Handle } from 'remix/component'

import { formKey, formatTime } from '../../../ui/format.ts'
import { SelectAll } from '../public/select-all.tsx'
import type { BookRow } from './data.ts'
import { SubmitButton } from '../../../ui/public/submit-button.tsx'

// New audiobooks: one row per book. Files in the same folder start out as one book;
// Merge and Split fix books that were grouped wrongly.
export function BookForm(handle: Handle<{ action: string; books: BookRow[]; form?: FormData }>) {
  return () => {
    let { action, books, form } = handle.props
    let typed = (name: string, stored: string) => {
      let value = form?.get(name)
      return typeof value === 'string' ? value : stored
    }

    return (
      <form method="post" class="review-form" data-rmx-key={formKey(books.map((book) => [book.item.id, book.item.title, book.files.length]))} action={action}>
        <input type="hidden" name="type" value="audiobooks" />
        <details class="review-help">
          <summary>How this works</summary>
          <p>
            Fill in the rows, tick them and click <strong>Import selected</strong>. Imported books move to Audiobooks and leave
            this list.
          </p>
          <p class="muted">Files in the same folder start out as one book. "In file" is what the file itself says.</p>
        </details>
        <table class="review-table">
          <thead>
            <tr>
              <th>
                <SelectAll />
              </th>
              <th>Title</th>
              <th>Author</th>
              <th>Narrator</th>
              <th>Files</th>
            </tr>
          </thead>
          <tbody>
            {books.map(({ item, files, duration, chapters, tags }) => {
              let inFile = [tags.title || tags.album, tags.artist || tags.album_artist].filter(Boolean).join(' — ')
              let folder = files.length > 1 ? files[0].relative_path.split('/').slice(0, -1).join('/') : files[0].relative_path
              return (
                <tr key={item.id}>
                  <td class="review-tick">
                    <input
                      type="checkbox"
                      name="selected"
                      value={item.id}
                      checked={form ? form.getAll('selected').includes(item.id) : false}
                      aria-label={`Select ${item.title}`}
                    />
                  </td>
                  <td class="review-title">
                    <input name={`title:${item.id}`} size={45} aria-label="Title" defaultValue={typed(`title:${item.id}`, item.title)} />
                  </td>
                  <td data-label="Author">
                    <input name={`author:${item.id}`} size={20} aria-label="Author" defaultValue={typed(`author:${item.id}`, '')} />
                  </td>
                  <td data-label="Narrator">
                    <input name={`narrator:${item.id}`} size={20} aria-label="Narrator" defaultValue={typed(`narrator:${item.id}`, '')} />
                  </td>
                  <td class="review-file">
                    {folder}
                    <div class="muted">
                      {files.length} {files.length === 1 ? 'file' : 'files'} · {formatTime(duration)}
                      {chapters > 0 && ` · ${chapters} chapters`}
                    </div>
                    {inFile && <div class="muted">In file: {inFile}</div>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>

        <div class="sticky-bar">
          <span class="muted">Only ticked rows are imported.</span>
          <SubmitButton name="intent" value="import" label="Import selected" pending="Importing…" class="primary" />
        </div>

        <h2>Wrong grouping?</h2>
        <p class="muted">
          Merge: the ticked rows become one book (e.g. a book split over several folders). Split: each file of the ticked
          rows becomes its own book (e.g. a folder that holds several books).
        </p>
        <div class="actions">
          <SubmitButton name="intent" value="merge" label="Merge ticked into one book" pending="Merging…" class="quiet" />
          <SubmitButton name="intent" value="split" label="Split ticked into one book per file" pending="Splitting…" class="quiet" />
        </div>
      </form>
    )
  }
}
