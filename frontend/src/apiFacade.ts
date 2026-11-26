import { createAuthSession, createHttpAdapter, createTokenStore, logoutSession, watchSessionChanges } from './httpAdapter'
import { sumKopecks } from './registerMoney'

export type UserRole = 'initiator' | 'treasurer' | 'manager' | 'admin'
export type PaymentStatus = 'draft' | 'approval' | 'approved' | 'in-register' | 'paid' | 'rejected'
export type FlowType = 'income' | 'payment'

export type User = { id: string; name: string; role: UserRole; email?: string }
export type Account = { id: string; name: string; currency: 'RUB'; openingBalance: number; openingBalanceKopecks: number }
export type DirectoryItem = { id: string; name: string; type?: FlowType; details?: string }
export type ApprovalLog = { paymentId: string; decision: 'approved' | 'rejected'; comment: string; date: string }
export type CashFlow = {
  id: string
  type: FlowType
  date: string
  accountId: string
  counterpartyId: string
  categoryId: string
  purpose: string
  amount: number
  amountKopecks: number
  status?: PaymentStatus
  priority?: 'low' | 'normal' | 'high'
  approvals?: ApprovalLog[]
}
export type CalendarDay = { date: string; income: number; outcome: number; endBalance: number; incomeKopecks: number; outcomeKopecks: number; endBalanceKopecks: number; hasGap: boolean; flows: CashFlow[] }
export type PaymentRegister = { id: string; date: string; status: 'draft' | 'sent' | 'paid'; totalKopecks: number; paymentIds: string[] }
export type PaymentHistoryEntry = { id: number; payment_id: number; company_id: number; actor_id: number | null; event: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; comment: string | null; created_at: string }
export type FlowDraft = Omit<CashFlow, 'id' | 'type' | 'amount'> & { type: FlowType; amountKopecks: number }

const requireKopecks = (value: number, minimum: 0 | 1) => {
  if (!Number.isSafeInteger(value) || value < minimum) throw new Error('Некорректная сумма в копейках')
  return value
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api'
const tokenKey = 'payment-calendar-token'
let backendOnline = false

const tokens = createTokenStore(() => localStorage.getItem(tokenKey), (value) => localStorage.setItem(tokenKey, value), () => localStorage.removeItem(tokenKey))
const token = tokens.get
const api = createHttpAdapter(API_BASE, token, (online) => { backendOnline = online })
const authSession = createAuthSession(tokens.set)
type ApiId = string | number
type AccountResponse = { id: ApiId; name: string; currency?: 'RUB' | null; opening_balance_kopecks?: number | null }
type DirectoryResponse = { id: ApiId; name: string; type?: string | null; inn?: string | null; details?: string | null }
type ApprovalResponse = { payment_id?: ApiId | null; decision?: string; comment?: string | null; created_at?: string | null }
type PaymentResponse = { id: ApiId; payment_date: string; account_id: ApiId; counterparty_id: ApiId; item_id: ApiId; purpose?: string | null; amount_kopecks: number; status?: string; priority?: string | null; approvals?: (ApprovalResponse | null)[] | null }
type IncomeResponse = { id: ApiId; income_date: string; account_id: ApiId; counterparty_id: ApiId; item_id: ApiId; amount_kopecks: number }
type RegistryResponse = { id: ApiId; registry_date: string; status: PaymentRegister['status']; payments?: { id: ApiId; amount_kopecks: number }[] | null }

const mapStatus = (status?: string): PaymentStatus => status === 'on_approval' ? 'approval' : status === 'in_registry' ? 'in-register' : (status as PaymentStatus) || 'draft'
const toAccount = (row: AccountResponse): Account => {
  const openingBalanceKopecks = row.opening_balance_kopecks ?? 0
  if (!Number.isSafeInteger(openingBalanceKopecks)) throw new Error('Некорректная сумма в копейках')
  return { id: String(row.id), name: row.name, currency: row.currency ?? 'RUB', openingBalance: openingBalanceKopecks / 100, openingBalanceKopecks }
}
const toDirectory = (row: DirectoryResponse): DirectoryItem => ({ id: String(row.id), name: row.name, type: row.type === 'income' ? 'income' : row.type === 'payment' || row.type === 'expense' ? 'payment' : undefined, details: row.inn ?? row.details ?? '' })
const toPayment = (row: PaymentResponse): CashFlow => ({ id: String(row.id), type: 'payment', date: row.payment_date, accountId: String(row.account_id), counterpartyId: String(row.counterparty_id), categoryId: String(row.item_id), purpose: row.purpose ?? '', amount: row.amount_kopecks / 100, amountKopecks: requireKopecks(row.amount_kopecks, 0), status: mapStatus(row.status), priority: row.priority === 'low' || row.priority === 'normal' || row.priority === 'high' ? row.priority : 'normal', approvals: Array.isArray(row.approvals) ? row.approvals.flatMap((approval: ApprovalResponse | null): ApprovalLog[] => approval && (approval.decision === 'approved' || approval.decision === 'rejected') ? [{ paymentId: String(approval.payment_id ?? row.id), decision: approval.decision, comment: approval.comment ?? '', date: approval.created_at ?? '' }] : []) : [] })
const toIncome = (row: IncomeResponse): CashFlow => ({ id: `i-${row.id}`, type: 'income', date: row.income_date, accountId: String(row.account_id), counterpartyId: String(row.counterparty_id), categoryId: String(row.item_id), purpose: 'Плановое поступление', amount: row.amount_kopecks / 100, amountKopecks: requireKopecks(row.amount_kopecks, 0) })
export const paymentCalendarApi = {
  apiBase: API_BASE,
  isBackendOnline: () => backendOnline,
  watchExternalSession: (onChange: () => void) => watchSessionChanges(window, localStorage, tokenKey, () => {
    authSession.invalidate()
    tokens.invalidate()
    backendOnline = false
    onChange()
  }),
  login: async (email: string, password: string) => {
    const result = await authSession.login(() => api<{ user: User; token: string }>('/login', { method: 'POST', body: JSON.stringify({ email, password }) }))
    return { ...result.user, id: String(result.user.id), role: result.user.role ?? 'treasurer' }
  },
  logout: () => { authSession.invalidate(); return logoutSession(token, tokens.clear, () => api('/logout', { method: 'POST' }), () => { backendOnline = false }) },
  restoreSession: async () => {
    if (!token()) throw new Error('No token')
    const user = await api<User>('/me')
    return { ...user, id: String(user.id), role: user.role ?? 'treasurer' }
  },
  getUsers: async () => (await api<User[]>('/users')).map((user) => ({ ...user, id: String(user.id) })),
  createUser: async (draft: { name: string; email: string; password: string; role: UserRole }) => {
    const user = await api<User>('/users', { method: 'POST', body: JSON.stringify(draft) })
    return { ...user, id: String(user.id) }
  },
  getDebugUsers: async () => (await api<User[]>('/debug/users')).map((user) => ({ ...user, id: String(user.id) })),
  debugLogin: async (userId: string) => {
    const result = await authSession.login(() => api<{ user: User; token: string }>(`/debug/login/${userId}`, { method: 'POST' }))
    return { ...result.user, id: String(result.user.id) }
  },
  getAccounts: async () => (await api<AccountResponse[]>('/accounts')).map(toAccount),
  getCounterparties: async () => (await api<DirectoryResponse[]>('/counterparties')).map(toDirectory),
  getCategories: async () => (await api<DirectoryResponse[]>('/items')).map(toDirectory),
  createAccount: async (draft: { name: string; openingBalanceKopecks: number }) => toAccount(await api<AccountResponse>('/accounts', { method: 'POST', body: JSON.stringify({ name: draft.name, currency: 'RUB', opening_balance_kopecks: requireKopecks(draft.openingBalanceKopecks, 0) }) })),
  createCounterparty: async (draft: { name: string; inn: string }) => toDirectory(await api<DirectoryResponse>('/counterparties', { method: 'POST', body: JSON.stringify(draft) })),
  createCategory: async (draft: { name: string; type: FlowType }) => toDirectory(await api<DirectoryResponse>('/items', { method: 'POST', body: JSON.stringify({ ...draft, type: draft.type === 'payment' ? 'expense' : 'income' }) })),
  getRegisters: async () => (await api<RegistryResponse[]>('/registries')).map((r) => ({ id: String(r.id), date: r.registry_date, status: r.status as PaymentRegister['status'], totalKopecks: sumKopecks((r.payments ?? []).map((payment) => payment.amount_kopecks)), paymentIds: (r.payments ?? []).map((p) => String(p.id)) })),
  getPaymentHistory: async (id: string) => api<PaymentHistoryEntry[]>(`/payments/${encodeURIComponent(id)}/history`),
  getFlows: async () => {
    const [payments, incomes] = await Promise.all([api<PaymentResponse[]>('/payments'), api<IncomeResponse[]>('/incomes')])
    return [...payments.map(toPayment), ...incomes.map(toIncome)]
  },
  createFlow: async (draft: FlowDraft) => {
    if (!token()) throw new Error('Требуется авторизация')
      if (draft.type === 'income') {
        const created = await api<IncomeResponse>('/incomes', { method: 'POST', body: JSON.stringify({ account_id: draft.accountId, counterparty_id: draft.counterpartyId, item_id: draft.categoryId, amount_kopecks: requireKopecks(draft.amountKopecks, 1), income_date: draft.date }) })
        return toIncome(created)
      }
      const created = await api<PaymentResponse>('/payments', { method: 'POST', body: JSON.stringify({ account_id: draft.accountId, counterparty_id: draft.counterpartyId, item_id: draft.categoryId, amount_kopecks: requireKopecks(draft.amountKopecks, 1), payment_date: draft.date, purpose: draft.purpose, priority: draft.priority ?? 'normal', status: draft.status ?? 'draft' }) })
      return toPayment(created)
  },
  moveFlow: async (id: string, date: string) => {
    if (id.startsWith('i-')) throw new Error('Only payments can be moved')
    if (!token()) throw new Error('Требуется авторизация')
    const updated = await api<PaymentResponse>(`/payments/${id}`, { method: 'PATCH', body: JSON.stringify({ payment_date: date }) })
    return toPayment(updated)
  },
  setStatus: async (id: string, status: PaymentStatus, comment = 'Frontend action') => {
    const updated = status === 'approval'
      ? await api<PaymentResponse>(`/payments/${id}/submit`, { method: 'POST' })
      : await api<PaymentResponse>(`/payments/${id}/decide`, { method: 'POST', body: JSON.stringify({ decision: status, comment }) })
    return toPayment(updated)
  },
  createRegistry: async (accountId: string, date: string) => {
      return api<RegistryResponse>('/registries', { method: 'POST', body: JSON.stringify({ account_id: accountId, registry_date: date }) })
  },
  markRegistryPaid: async (id: string) => api(`/registries/${id}/mark-paid`, { method: 'POST' }),
  exportRegistry: async (id: string): Promise<Blob> => {
    try {
      return await api.blob(`/registries/${encodeURIComponent(id)}/export`)
    } catch {
      throw new Error('Не удалось выгрузить реестр')
    }
  },
  getCalendar: async (start: string, end: string, accountId: string, sourceFlows: CashFlow[]): Promise<CalendarDay[]> => {
    const params = new URLSearchParams({ from: start, to: end })
    if (accountId !== 'all') params.set('account_id', accountId)
    const response = await api<Record<string, { days: Record<string, { income: number; expense: number; balance: number; is_gap: boolean }> }>>(`/calendar?${params}`)
    const byDate = new Map<string, { income: bigint; outcome: bigint; endBalance: bigint; hasGap: boolean }>()
    for (const account of Object.values(response)) {
      for (const [date, day] of Object.entries(account.days)) {
        if (![day.income, day.expense, day.balance].every(Number.isSafeInteger)) throw new Error('Некорректная или слишком большая сумма календаря')
        const previous = byDate.get(date) ?? { income: 0n, outcome: 0n, endBalance: 0n, hasGap: false }
        byDate.set(date, { income: previous.income + BigInt(day.income), outcome: previous.outcome + BigInt(day.expense), endBalance: previous.endBalance + BigInt(day.balance), hasGap: previous.hasGap || day.is_gap })
      }
    }
    const safeNumber = (value: bigint): number => {
      const max = BigInt(Number.MAX_SAFE_INTEGER)
      if (value > max || value < -max) throw new Error('Некорректная или слишком большая сумма календаря')
      return Number(value)
    }
    return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, day]) => {
      const income = safeNumber(day.income), outcome = safeNumber(day.outcome), endBalance = safeNumber(day.endBalance)
      return {
        date, income: income / 100, outcome: outcome / 100, endBalance: endBalance / 100,
        incomeKopecks: income, outcomeKopecks: outcome, endBalanceKopecks: endBalance, hasGap: day.hasGap,
        flows: sourceFlows.filter((flow) => flow.date === date && (accountId === 'all' || flow.accountId === accountId)),
      }
    })
  },
}
