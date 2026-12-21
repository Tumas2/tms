import * as assert from 'remix/assert'
import { describe, it } from 'remix/test'

import { addressesFor } from './announce.ts'

describe('addressesFor', () => {
  let addresses = [
    { address: '192.168.1.10', netmask: '255.255.255.0' },
    { address: '10.0.5.2', netmask: '255.255.0.0' },
  ]

  it("answers with the address on the asker's network", () => {
    assert.deepEqual(addressesFor('192.168.1.34', addresses), ['192.168.1.10'])
    assert.deepEqual(addressesFor('10.0.9.9', addresses), ['10.0.5.2'])
  })

  it('answers with every LAN address when the asker is elsewhere or unknown', () => {
    assert.deepEqual(addressesFor('172.16.0.4', addresses), ['192.168.1.10', '10.0.5.2'])
    assert.deepEqual(addressesFor(null, addresses), ['192.168.1.10', '10.0.5.2'])
  })
})
