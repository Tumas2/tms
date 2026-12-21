// The parts of multicast-dns (no types of its own) that announce.ts uses.
declare module 'multicast-dns' {
  interface Question {
    name: string
    type: string
  }
  interface Answer {
    name: string
    type: string
    ttl?: number
    flush?: boolean
    data: unknown
  }
  interface RemoteInfo {
    address: string
  }
  interface MulticastDns {
    on(event: 'query', listener: (packet: { questions: Question[] }, rinfo: RemoteInfo) => void): void
    respond(packet: { answers: Answer[]; additionals?: Answer[] }, callback?: () => void): void
    destroy(callback?: () => void): void
  }
  export default function multicastDns(options?: Record<string, unknown>): MulticastDns
}
