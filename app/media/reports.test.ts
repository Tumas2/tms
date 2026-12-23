import * as crypto from 'node:crypto'
import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { openReport, redact, sealReport } from './report-seal.ts'
import { db, migrateDatabase } from '../data/db.ts'
import { dailyDue, keepsStopping, reportsByItself, retryAfter, setReportsByItself } from './reports.ts'

describe('reports', () => {
  it('opens only with the private key, and only unchanged', () => {
    let keys = crypto.generateKeyPairSync('rsa', { modulusLength: 4096, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
    let sealed = sealReport({ 'tms.log': 'Åke watched Dune' }, keys.publicKey)
    assert.equal(sealed.includes('Dune'), false)
    assert.deepEqual(openReport(sealed, keys.privateKey), { 'tms.log': 'Åke watched Dune' })
    sealed[sealed.length - 1] ^= 1
    assert.throws(() => openReport(sealed, keys.privateKey))
  })

  it('leaves out keys, cookies and addresses with keys in them', () => {
    let text = redact(
      [
        'Setting option http-header-fields = Cookie: tms_user=abc',
        'GET https://feeds.example.com/rss?auth=s3cret failed',
        'http://192.168.0.5:4100/search?q=dune',
        'smb://me:hunter22@nas/films',
        'api_key=123456789 used',
        'the key 0123456789abcdef',
      ].join('\n'),
      ['0123456789abcdef'],
    )
    for (let secret of ['tms_user=abc', 's3cret', 'hunter22', '123456789', '0123456789abcdef']) assert.equal(text.includes(secret), false, secret)
    assert.ok(text.includes('https://feeds.example.com/rss?'))
    assert.ok(text.includes('search?q=dune'))
  })

  it('is quick with an endless line', () => {
    let started = Date.now()
    for (let piece of ['a', 'http://a', 'a:', 'cookie', 'a://b:']) redact(piece.repeat(1_500_000 / piece.length))
    assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`)
  })

  it('waits longer each time, up to a day', () => {
    assert.deepEqual([0, 1, 2, 20].map((n) => retryAfter(n) / 60_000), [5, 10, 20, 1440])
  })

  it('sends one a day for a week, then goes back to the choice before', async () => {
    await migrateDatabase()
    let hour = 3600_000
    let start = Date.now()
    await setReportsByItself(db, 'off', start)
    await setReportsByItself(db, 'daily', start)
    let sent = 0
    for (let h = 0; h < 24 * 10; h++) if (await dailyDue(db, start + h * hour)) sent++
    assert.equal(sent, 7)
    assert.equal((await reportsByItself(db, start + 6 * 24 * hour)).choice, 'daily')
    assert.equal((await reportsByItself(db, start + 8 * 24 * hour)).choice, 'off')
  })

  it('sees TMS stopping again and again, not restarts someone asked for', () => {
    let now = 10_000_000
    let start = (ago: number, clean: boolean) => ({ at: now - ago * 60_000, clean })
    assert.equal(keepsStopping([start(9, false), start(6, false), start(3, false), start(0, false)], now), true)
    assert.equal(keepsStopping([start(9, true), start(6, true), start(3, false), start(0, false)], now), false)
    assert.equal(keepsStopping([start(300, false), start(200, false), start(100, false), start(0, false)], now), false)
  })
})
