import { openLazyFile } from 'remix/fs'
import { createFileResponse } from 'remix/response/file'
import { createController } from 'remix/router'

import { images } from '../../data/tables.ts'
import { imagePath, imageSizes } from '../../media/images.ts'
import type { ImageSize } from '../../media/images.ts'
import { routes } from '../../routes.ts'

export default createController(routes.images, {
  actions: {
    async show(context) {
      let image = await context.db.find(images, context.params.imageId)
      let size = context.params.size as ImageSize
      if (!image || !imageSizes.includes(size)) return new Response('Not found', { status: 404 })
      try {
        // Image files never change (a new upload gets a new id), so browsers may cache them for good.
        return await createFileResponse(openLazyFile(imagePath(image, size), { type: 'image/webp' }), context.request, {
          cacheControl: 'public, max-age=31536000, immutable',
        })
      } catch {
        return new Response('Not found', { status: 404 })
      }
    },
  },
})
