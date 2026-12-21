import * as os from 'node:os'
import multicastDns from 'multicast-dns'
import type { Answer } from 'multicast-dns'
import type { Database } from 'remix/data-table'

import { loadServerInfo } from '../data/server-info.ts'

// Announces the server on the local network (mDNS/DNS-SD, service type _tms._tcp) so apps can find it.
// It uses its own host name (tms-<id>.local), not the machine's, so it never clashes with Avahi.
// Each answer carries the server's address on the asker's network, never a container bridge's.
// Needs the container on the host's network (dev.sh); turned on with TMS_ANNOUNCE=1.

const SERVICE = '_tms._tcp.local'
const SERVICES = '_services._dns-sd._udp.local'
// Container and VM bridges: their addresses can't be reached from other devices.
const BRIDGES = /^(podman|docker|veth|cni|br-|virbr|flannel|cali|tun|tap)/

interface Address {
  address: string
  netmask: string
}

export function lanAddresses(): Address[] {
  return Object.entries(os.networkInterfaces()).flatMap(([name, addrs]) =>
    BRIDGES.test(name) ? [] : (addrs ?? []).filter((a) => a.family === 'IPv4' && !a.internal).map((a) => ({ address: a.address, netmask: a.netmask })),
  )
}

function toNumber(ip: string): number {
  return ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0
}

// The address(es) to answer with: the one on the asker's network, or all LAN addresses.
export function addressesFor(asker: string | null, addresses: Address[]): string[] {
  if (asker && /^\d+\.\d+\.\d+\.\d+$/.test(asker)) {
    let same = addresses.find((a) => (toNumber(a.address) & toNumber(a.netmask)) === (toNumber(asker) & toNumber(a.netmask)))
    if (same) return [same.address]
  }
  return addresses.map((a) => a.address)
}

export async function startAnnouncing(db: Database, port: number): Promise<() => Promise<void>> {
  let info = await loadServerInfo(db)
  let instance = `TMS on ${info.name}.${SERVICE}`
  let host = `tms-${info.id.slice(-8)}.local`
  let mdns = multicastDns()

  let records = (asker: string | null, ttl = 120): { answers: Answer[]; additionals: Answer[] } => ({
    answers: [{ name: SERVICE, type: 'PTR', ttl, data: instance }],
    additionals: [
      { name: instance, type: 'SRV', ttl, flush: true, data: { port, target: host, priority: 0, weight: 0 } },
      { name: instance, type: 'TXT', ttl, flush: true, data: [`id=${info.id}`, 'path=/'] },
      ...addressesFor(asker, lanAddresses()).map((address) => ({ name: host, type: 'A', ttl, flush: true, data: address })),
    ],
  })

  mdns.on('query', (packet, rinfo) => {
    for (let question of packet.questions) {
      let name = question.name.toLowerCase()
      if (name === SERVICES && (question.type === 'PTR' || question.type === 'ANY')) {
        mdns.respond({ answers: [{ name: SERVICES, type: 'PTR', ttl: 120, data: SERVICE }] })
      } else if (name === SERVICE || name === instance.toLowerCase() || name === host) {
        let { answers, additionals } = records(rinfo.address)
        // Asked for the instance or the host directly: those records are the answer.
        mdns.respond(name === SERVICE ? { answers, additionals } : { answers: [...answers, ...additionals] })
      }
    }
  })

  // Tell the network straight away, so apps that are already looking see it.
  mdns.respond(records(null))

  // Goodbye (TTL 0) so apps drop it at once when the server stops.
  return () => new Promise((resolve) => mdns.respond(records(null, 0), () => mdns.destroy(() => resolve())))
}
