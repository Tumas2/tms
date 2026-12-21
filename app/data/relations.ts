import { belongsTo, hasMany, hasOne } from 'remix/data-table'

import { mediaFiles, mediaItems, movieInfo, tracks } from './tables.ts'

export const fileItem = belongsTo(mediaFiles, mediaItems, { foreignKey: 'item_id' })
export const fileTracks = hasMany(mediaFiles, tracks, { foreignKey: 'file_id' })
export const itemFiles = hasMany(mediaItems, mediaFiles, { foreignKey: 'item_id' })
export const itemMovieInfo = hasOne(mediaItems, movieInfo, { foreignKey: 'item_id' })
