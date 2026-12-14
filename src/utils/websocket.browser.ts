/**
 * Opens a WebSocket with the browser's client. Browsers cannot set handshake headers, so `headers` is ignored.
 */
export function openWebSocket(url: string, protocols: string[] = [], _headers?: Record<string, string>): WebSocket {
  return new WebSocket(url, protocols)
}
