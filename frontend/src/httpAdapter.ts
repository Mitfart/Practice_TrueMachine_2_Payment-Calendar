export function createTokenStore(read: () => string | null, write: (token: string) => void, remove: () => void) {
  let value = read()
  return {
    get: () => value,
    set: (token: string) => { value = token; write(token) },
    clear: () => { const previous = value; value = null; if (previous !== null && read() === previous) remove() },
    invalidate: () => { value = null },
  }
}

export function watchSessionChanges(target: EventTarget, storage: object, key: string, onChange: () => void): () => void {
  const listener = (event: Event) => {
    const change = event as StorageEvent
    if (change.storageArea === storage && (change.key === key || change.key === null)) onChange()
  }
  target.addEventListener('storage', listener)
  return () => target.removeEventListener('storage', listener)
}

export function createAuthSession(saveToken: (token: string) => void) {
  let revision = 0
  return {
    invalidate() { revision++ },
    async login<T extends { token: string }>(request: () => Promise<T>): Promise<T> {
      const current = ++revision
      const result = await request()
      if (current !== revision) throw new Error('Stale login request')
      saveToken(result.token)
      return result
    },
  }
}

export async function logoutSession(token: () => string | null, clearToken: () => void, sendLogout: () => Promise<unknown>, markOffline: () => void): Promise<true> {
  const request = token() ? sendLogout() : Promise.resolve()
  clearToken()
  markOffline()
  try {
    await request
    return true
  } finally {
    if (!token()) markOffline()
  }
}

export function createHttpAdapter(
  base: string,
  token: () => string | null,
  setOnline: (online: boolean) => void,
  request: typeof fetch = (...args) => fetch(...args),
) {
  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set('Accept', 'application/json')
    if (!(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
    if (token()) headers.set('Authorization', `Bearer ${token()}`)
    let response: Response
    try {
      response = await request(`${base}${path}`, { ...init, headers })
    } catch (error) {
      setOnline(false)
      throw error
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { message?: unknown } | null
      throw new Error(response.status === 422 && typeof body?.message === 'string' ? body.message : 'Ошибка сервера')
    }
    setOnline(true)
    return response
  }

  async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await send(path, init)
    return response.status === 204 ? undefined as T : await response.json() as T
  }

  api.blob = async (path: string, init: RequestInit = {}): Promise<Blob> => (await send(path, init)).blob()
  return api
}
