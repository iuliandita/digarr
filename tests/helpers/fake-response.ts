/** Response stand-in that survives repeated use by one mock: every `body` read is a new stream. */
export function fakeResponse(text: string, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    get body() {
      return new Response(text).body
    },
    text: async () => text,
  }
}
