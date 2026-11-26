import type { Account, CalendarDay, CashFlow, DirectoryItem, PaymentRegister, User } from './apiFacade'

type CalendarApi = {
  getAccounts: () => Promise<Account[]>
  getCounterparties: () => Promise<DirectoryItem[]>
  getCategories: () => Promise<DirectoryItem[]>
  getUsers: () => Promise<User[]>
  getFlows: () => Promise<CashFlow[]>
  getCalendar: (start: string, end: string, accountId: string, flows: CashFlow[]) => Promise<CalendarDay[]>
}

type LoadOptions = { period: string; periodMode: 'week' | 'month' | 'custom'; weekStart?: string; customStart: string; customEnd: string; accountId: string; isAdmin: boolean }
type Snapshot = { accounts: Account[]; counterparties: DirectoryItem[]; categories: DirectoryItem[]; users: User[]; flows: CashFlow[]; days: CalendarDay[] }
type Callbacks = { clear: () => void; loaded: (snapshot: Snapshot) => void; invalid: () => void; failed: () => void }

export function createSessionRequests(getRegisters: () => Promise<PaymentRegister[]>, callbacks: { clear: () => void; loaded: (items: PaymentRegister[]) => void; failed: () => void }) {
  let session = 0
  let registryRequest = 0
  return {
    change() { session++; registryRequest++; callbacks.clear() },
    invalidate() { session++; registryRequest++ },
    capture() { const current = session; return () => current === session },
    async loadRegisters() {
      const current = session
      const request = ++registryRequest
      try {
        const items = await getRegisters()
        if (current === session && request === registryRequest) callbacks.loaded(items)
      } catch {
        if (current === session && request === registryRequest) callbacks.failed()
      }
    },
  }
}

export function createCalendarReload(loader: { load: (options: LoadOptions) => Promise<void> }, initial: LoadOptions) {
  let current = initial
  return {
    update(options: LoadOptions) { current = options },
    load() { return loader.load(current) },
  }
}

export function createCalendarLoader(api: CalendarApi, callbacks: Callbacks) {
  let revision = 0
  return {
    invalidate() { revision++ },
    async load({ period, periodMode, weekStart, customStart, customEnd, accountId, isAdmin }: LoadOptions) {
      const request = ++revision
      if ((periodMode === 'month' || (periodMode === 'week' && weekStart === undefined)) && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
        callbacks.invalid()
        return
      }
      let start: string
      let end: string
      if (periodMode === 'custom') {
        start = customStart
        end = customEnd
      } else {
        start = periodMode === 'week' ? (weekStart ?? `${period}-01`) : `${period}-01`
        const [year, month] = period.split('-').map(Number)
        const last = periodMode === 'week' ? new Date(`${start}T00:00:00Z`) : new Date(Date.UTC(year, month, 0))
        if (Number.isNaN(last.getTime()) || (periodMode === 'week' && last.toISOString().slice(0, 10) !== start)) {
          callbacks.invalid()
          return
        }
        if (periodMode === 'week') last.setUTCDate(last.getUTCDate() + 6)
        end = last.toISOString().slice(0, 10)
      }
      if (!start || !end || start > end) {
        callbacks.invalid()
        return
      }
      callbacks.clear()
      try {
        const flowsRequest = api.getFlows()
        const [accounts, counterparties, categories, users, flows, days] = await Promise.all([
          api.getAccounts(), api.getCounterparties(), api.getCategories(), isAdmin ? api.getUsers() : Promise.resolve([]), flowsRequest,
          flowsRequest.then((nextFlows) => {
            if (request !== revision) throw new Error('Stale calendar request')
            return api.getCalendar(start, end, accountId, nextFlows)
          }),
        ])
        if (request === revision) callbacks.loaded({ accounts, counterparties, categories, users, flows, days })
      } catch {
        if (request === revision) callbacks.failed()
      }
    },
  }
}
