import { createServer } from 'http'
import { Bee } from '../src'

let i = 12000

const responses = new Map<string, string>()

responses.set(
  'POST /bzz?name=filename.txt',
  JSON.stringify({
    reference: 'f8b2ad296d64824a8fe51a33ff15fe8668df13a20ad3d4eea4bb97ca600029aa',
  }),
)

export interface MockedResponse {
  body: string | ((call: MockedCall) => string)
  headers?: Record<string, string>
}

export interface MockedCall {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
}

export async function mocked(
  runnable: (bee: Bee) => Promise<void>,
  extraResponses: Record<string, MockedResponse> = {},
): Promise<MockedCall[]> {
  const calls: MockedCall[] = []

  return new Promise(resolve => {
    const server = createServer((req, res) => {
      const identifier = (req.method || 'GET') + ' ' + (req.url || '/')
      const call = { method: req.method || 'GET', url: req.url || '/', headers: req.headers }
      calls.push(call)

      const extra = extraResponses[identifier]

      if (extra) {
        res.writeHead(200, { 'content-type': 'application/json', ...extra.headers })
        res.end(typeof extra.body === 'function' ? extra.body(call) : extra.body)

        return
      }

      const response = responses.get(identifier)

      if (!response) {
        res.end('Not found - ' + identifier)
      }
      res.end(response)
    })
    const port = i++
    server.listen(port, async () => {
      try {
        await runnable(new Bee(`http://localhost:${port}`))
      } finally {
        server.close(() => {
          resolve(calls)
        })
      }
    })
  })
}
