import { openWebSocket } from '../../src/utils/websocket'

const calls: unknown[][] = []

class FakeWebSocket {
  constructor(...args: unknown[]) {
    calls.push(args)
  }
}

let original: typeof WebSocket

beforeAll(() => {
  original = globalThis.WebSocket
  globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket
})

afterAll(() => {
  globalThis.WebSocket = original
})

beforeEach(() => {
  calls.length = 0
})

test('uses the global WebSocket in browsers', () => {
  expect(openWebSocket('ws://localhost:1633/pss/subscribe/00')).toBeInstanceOf(FakeWebSocket)
  expect(calls).toEqual([['ws://localhost:1633/pss/subscribe/00', []]])
})

test('passes the subprotocols and drops the headers, which browsers cannot send', () => {
  openWebSocket('ws://localhost:1633/chunks/stream', ['bee-chunk-stream-v1'], { authorization: 'Bearer token' })

  expect(calls).toEqual([['ws://localhost:1633/chunks/stream', ['bee-chunk-stream-v1']]])
})
