export class ResponseTooLargeError extends Error {
  constructor(public maxBytes: number) {
    super(`Response body exceeds the ${maxBytes} byte limit`)
    this.name = 'ResponseTooLargeError'
  }
}

/** Reads a body as text, counting decompressed bytes and cancelling once the limit is passed. */
export async function readTextCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const parts: string[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > maxBytes) {
      await reader.cancel()
      throw new ResponseTooLargeError(maxBytes)
    }
    parts.push(decoder.decode(value, { stream: true }))
  }
  parts.push(decoder.decode())
  return parts.join('')
}
