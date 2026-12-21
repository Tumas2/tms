import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { isPreparedDir, PREPARED_FOLDER, preparedDirFor, processedDir } from './prepared-place.ts'

describe('where prepared versions live', () => {
  it('with a library TMS can write to, in its hidden folder', () => {
    let root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-lib-'))
    assert.equal(preparedDirFor({ root_path: root }, 'file-1'), path.join(root, PREPARED_FOLDER, 'file-1'))
    fs.rmSync(root, { recursive: true, force: true })
  })

  it("else (or a library that's gone) in TMS's own folder", () => {
    assert.equal(preparedDirFor({ root_path: '/no/such/folder' }, 'file-1'), path.join(processedDir, 'file-1'))
    assert.equal(preparedDirFor(null, 'file-1'), path.join(processedDir, 'file-1'))
  })

  it('only deletes folders it made', () => {
    assert.equal(isPreparedDir(path.join(processedDir, 'file-1')), true)
    assert.equal(isPreparedDir(`/mnt/movies/${PREPARED_FOLDER}/file-1`), true)
    assert.equal(isPreparedDir('/mnt/movies/Dune (2021)'), false)
    assert.equal(isPreparedDir(`/mnt/movies/${PREPARED_FOLDER}`), false)
  })
})
