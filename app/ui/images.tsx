import type { Handle } from 'remix/component'

import type { Image, ImageKind } from '../data/tables.ts'
import { routes } from '../routes.ts'

interface Props {
  images: Image[]
  // Which kinds to offer (all by default), and names to use instead of Cover / Banner / Gallery.
  kinds?: ImageKind[]
  names?: Partial<Record<ImageKind, string>>
  note?: string
  // Show the cover round, as it will look (a channel's picture).
  roundCover?: boolean
  // After a failed save: what was ticked.
  form?: FormData
}

const labels: Record<ImageKind, string> = { cover: 'Cover', banner: 'Banner', gallery: 'Gallery' }

// Image fields inside an edit page's form (multipart): choose new files, tick images to remove.
// Nothing changes until the page's Save; see saveImageChanges.
export function ImageFields(handle: Handle<Props>) {
  return () => {
    let { images, kinds = ['cover', 'banner', 'gallery'], names = {}, note, roundCover, form } = handle.props
    let label = (kind: ImageKind) => names[kind] ?? labels[kind]
    let ticked = new Set(form ? form.getAll('image_remove').map(String) : [])

    return (
      <section class="form-card">
        <h2>{kinds.length === 1 ? label(kinds[0]) : 'Images'}</h2>
        <p class="muted">{note ?? 'Saved with Save changes. Converted to WebP and shrunk. Max 25 MB each.'}</p>
        {kinds.map((kind) => {
          let ofKind = images.filter((image) => image.kind === kind)
          let gallery = kind === 'gallery'
          let previewStyle =
            kind === 'cover' ? (roundCover ? 'width: 180px; height: 180px; border-radius: 50%; object-fit: cover' : 'height: 180px') : 'height: 120px'
          return (
            <div key={kind} class="image-kind">
              {kinds.length > 1 && <h3>{label(kind)}</h3>}
              {ofKind.length > 0 && (
                <div class="image-tiles">
                  {ofKind.map((image) => (
                    <span key={image.id} class="image-tile">
                      <a href={routes.images.show.href({ imageId: image.id, size: 'large' })} target="_blank">
                        <img src={routes.images.show.href({ imageId: image.id, size: 'small' })} alt={`${label(kind)} image`} style={previewStyle} />
                      </a>
                      <label class="link-remove">
                        <input type="checkbox" name="image_remove" value={image.id} checked={ticked.has(image.id)} />
                        Remove
                      </label>
                    </span>
                  ))}
                </div>
              )}
              <label class="field">
                {gallery ? 'Add images' : ofKind.length ? `Choose a new ${label(kind).toLowerCase()}` : `Choose a ${label(kind).toLowerCase()}`}
                <input type="file" name={`image_new_${kind}`} accept="image/*" multiple={gallery} />
              </label>
            </div>
          )
        })}
      </section>
    )
  }
}
