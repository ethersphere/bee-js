import { BeeError } from './error.js'

const ABNORMAL_CLOSURE = 1006

/**
 * Opens a WebSocket with the client built into Node.js 22 and newer. It takes the handshake
 * headers in a non-standard init object, so request headers such as `Authorization` reach the node.
 */
export function openWebSocket(url: string, protocols: string[] = [], headers?: Record<string, string>): WebSocket {
  if (typeof globalThis.WebSocket !== 'function') {
    throw new BeeError('WebSocket is not available: bee-js requires Node.js 22 or newer')
  }

  const ws =
    !headers || Object.keys(headers).length === 0
      ? new WebSocket(url, protocols)
      : new WebSocket(url, { protocols, headers } as unknown as string[])

  closeAfterFailedHandshake(ws)

  return ws
}

/**
 * Node.js 22 fires no `close` event after a failed handshake, unlike browsers, Node.js 24 and `ws`.
 * Subscriptions report `onClose` from that event, so one is fired here, and a later one from the
 * runtime is dropped.
 */
function closeAfterFailedHandshake(ws: WebSocket): void {
  let closed = false

  ws.addEventListener('close', event => {
    if (closed) {
      event.stopImmediatePropagation()
    }
    closed = true
  })
  ws.addEventListener('error', () => {
    if (ws.readyState !== WebSocket.CONNECTING) {
      return
    }
    setTimeout(() => {
      if (!closed) {
        // Node.js 22 has no global CloseEvent
        ws.dispatchEvent(Object.assign(new Event('close'), { code: ABNORMAL_CLOSURE, reason: '', wasClean: false }))
      }
    })
  })
}
