import { createServer, IncomingHttpHeaders, Server } from 'node:http'
import { AddressInfo } from 'node:net'
import { Bee } from '../../src'

const reference = 'ab'.repeat(32)

let server: Server
let bee: Bee
let lastMethod: string | undefined
let lastUrl: URL
let lastHeaders: IncomingHttpHeaders
let disposition: string | undefined

beforeAll(async () => {
  server = createServer((req, res) => {
    lastMethod = req.method
    lastUrl = new URL(req.url ?? '/', 'http://localhost')
    lastHeaders = req.headers

    if (lastUrl.pathname === '/tags') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ tags: [] }))

      return
    }

    res.writeHead(200, {
      'content-type': 'text/html',
      'content-length': '4096',
      ...(disposition ? { 'content-disposition': disposition } : {}),
    })
    res.end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  bee = new Bee(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
})

afterAll(async () => {
  await new Promise(resolve => server.close(resolve))
})

test('tag.getAll sends after alongside offset and limit', async () => {
  await bee.tag.getAll({ after: 42, offset: 1, limit: 10 })

  expect(lastUrl.searchParams.get('after')).toBe('42')
  expect(lastUrl.searchParams.get('offset')).toBe('1')
  expect(lastUrl.searchParams.get('limit')).toBe('10')
})

test('tag.getAll without after sends no after param', async () => {
  await bee.tag.getAll({ limit: 10 })

  expect(lastUrl.searchParams.has('after')).toBe(false)
})

test('tag.getAll rejects a negative after', async () => {
  await expect(bee.tag.getAll({ after: -1 })).rejects.toThrow()
})

test('file.probe sends HEAD for a path in a manifest and reads the file headers', async () => {
  disposition = 'inline; filename="index.html"'

  const info = await bee.file.probe(reference, 'docs/index.html')

  expect(lastMethod).toBe('HEAD')
  expect(lastUrl.pathname).toBe(`/bzz/${reference}/docs/index.html`)
  expect(info).toEqual({ contentLength: 4096, contentType: 'text/html', name: 'index.html' })
})

test('file.probe without a path targets the manifest root', async () => {
  await bee.file.probe(reference)

  expect(lastUrl.pathname).toBe(`/bzz/${reference}/`)
})

test('file.probe leaves the name unset when the entry has no filename', async () => {
  disposition = undefined

  expect((await bee.file.probe(reference, 'data.bin')).name).toBeUndefined()
})

test('file.probe sends download options as headers', async () => {
  await bee.file.probe(reference, 'index.html', { redundancyStrategy: 1 })

  expect(lastHeaders['swarm-redundancy-strategy']).toBe('1')
})
