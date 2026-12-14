/**
 * Returns the message of a WebSocket `error` event. Node.js passes an `ErrorEvent`, which may carry
 * one, browsers a plain `Event`, which never does.
 */
export function webSocketErrorMessage(event: Event): string {
  const message = (event as { message?: unknown }).message

  return typeof message === 'string' && message ? message : 'WebSocket error'
}
