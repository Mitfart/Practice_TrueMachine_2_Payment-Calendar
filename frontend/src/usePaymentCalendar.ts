import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { shortDate } from './format'
import { canMovePayment } from './paymentMovement'
import { createCalendarLoader, createCalendarReload, createSessionRequests } from './calendarLoader'
import { type Account, type ApprovalLog, type CalendarDay, type CashFlow, type DirectoryItem, type FlowDraft, type PaymentStatus, type PaymentRegister, type User, paymentCalendarApi } from './apiFacade'

export type Page = 'calendar' | 'requests' | 'receipts' | 'approvals' | 'register' | 'admin'
export type LoginState = { email: string; password: string; error: string; loading: boolean }
export type { ApprovalLog } from './apiFacade'

export const statusLabel: Record<PaymentStatus, string> = { draft: 'Черновик', approval: 'На согласовании', approved: 'Согласована', 'in-register': 'В реестре', paid: 'Демо: оплачена', rejected: 'Отклонена' }
export const roleLabel = { initiator: 'Сотрудник', treasurer: 'Сотрудник (прежняя роль казначея)', manager: 'Руководитель', admin: 'Администратор' } as const
export const pageLabel: Record<Page, string> = { calendar: 'Календарь', requests: 'Заявки', receipts: 'Поступления', approvals: 'Согласование', register: 'Реестр', admin: 'Управление данными' }
export const pageIcon: Record<Page, string> = { calendar: 'fa-calendar-days', requests: 'fa-file-invoice', receipts: 'fa-arrow-trend-up', approvals: 'fa-check-to-slot', register: 'fa-list-check', admin: 'fa-gear' }

const download = (name: string, file: Blob) => {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

const rolePages: Record<User['role'], Page[]> = {
  initiator: ['calendar', 'requests', 'receipts', 'register'],
  treasurer: ['calendar', 'requests', 'receipts', 'register'],
  manager: ['approvals', 'calendar'],
  admin: ['admin'],
}
const roleHome: Record<User['role'], Page> = {
  initiator: 'calendar',
  treasurer: 'calendar',
  manager: 'approvals',
  admin: 'admin',
}

type CalendarState = {
  page: Page
  setPage: React.Dispatch<React.SetStateAction<Page>>
  accountId: string
  setAccountId: React.Dispatch<React.SetStateAction<string>>
  period: string
  setPeriod: React.Dispatch<React.SetStateAction<string>>
  onlyGaps: boolean
  setOnlyGaps: React.Dispatch<React.SetStateAction<boolean>>
  categoryId: string
  setCategoryId: React.Dispatch<React.SetStateAction<string>>
  counterpartyId: string
  setCounterpartyId: React.Dispatch<React.SetStateAction<string>>
  status: string
  setStatus: React.Dispatch<React.SetStateAction<string>>
  weekStart: string
  setWeekStart: React.Dispatch<React.SetStateAction<string>>
  periodMode: 'week' | 'month' | 'custom'
  setPeriodMode: React.Dispatch<React.SetStateAction<'week' | 'month' | 'custom'>>
  customStart: string
  setCustomStart: React.Dispatch<React.SetStateAction<string>>
  customEnd: string
  setCustomEnd: React.Dispatch<React.SetStateAction<string>>
  draggedId: string | null
  setDraggedId: React.Dispatch<React.SetStateAction<string | null>>
  dragPoint: { x: number; y: number }
  setDragPoint: React.Dispatch<React.SetStateAction<{ x: number; y: number }>>
  user: User | null
  login: LoginState
  setLogin: React.Dispatch<React.SetStateAction<LoginState>>
  users: User[]
  accounts: Account[]
  counterparties: DirectoryItem[]
  categories: DirectoryItem[]
  flows: CashFlow[]
  days: CalendarDay[]
  selectedDay: CalendarDay | null
  setSelectedDay: React.Dispatch<React.SetStateAction<CalendarDay | null>>
  message: string
  setMessage: React.Dispatch<React.SetStateAction<string>>
  availablePages: Page[]
  payments: CashFlow[]
  receipts: CashFlow[]
  visibleDays: CalendarDay[]
  nearestGap?: CalendarDay
  monthEnd: number
  approvedPayments: CashFlow[]
  needsApproval: CashFlow[]
  approvalLog: ApprovalLog[]
  draggedFlow?: CashFlow
  reload: () => void
  submitLogin: (event: React.FormEvent) => void
  autoLogin: (nextUser: User) => void
  logout: () => void
  movePayment: (date: string) => void
  setPaymentStatus: (id: string, status: PaymentStatus, comment?: string) => void
  createFlow: (draft: FlowDraft) => Promise<boolean>
  createRegistry: (accountId: string, date: string) => void
  registers: PaymentRegister[]
  registryError: string
  markPaid: (id: string) => void
  exportRegistry: (id: string) => void
  createUser: (draft: { name: string; email: string; password: string; role: User['role'] }) => Promise<void>
}

export function usePaymentCalendar(): CalendarState {
  const [page, setPage] = useState<Page>('calendar')
  const [accountId, setAccountId] = useState('all')
  const [period, setPeriod] = useState(() => new Date().toLocaleDateString('sv-SE').slice(0, 7))
  const [onlyGaps, setOnlyGaps] = useState(false)
  const [categoryId, setCategoryId] = useState('all')
  const [counterpartyId, setCounterpartyId] = useState('all')
  const [status, setStatus] = useState('all')
  const [periodMode, setPeriodMode] = useState<'week' | 'month' | 'custom'>('month')
  const [weekStart, setWeekStart] = useState(() => new Date().toLocaleDateString('sv-SE'))
  const [customStart, setCustomStart] = useState(() => `${new Date().toLocaleDateString('sv-SE').slice(0, 7)}-01`)
  const [customEnd, setCustomEnd] = useState(() => new Date().toLocaleDateString('sv-SE'))
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dragPoint, setDragPoint] = useState({ x: 0, y: 0 })
  const [user, setUser] = useState<User | null>(null)
  const [login, setLogin] = useState<LoginState>({ email: '', password: '', error: '', loading: false })
  const [users, setUsers] = useState<User[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [counterparties, setCounterparties] = useState<DirectoryItem[]>([])
  const [categories, setCategories] = useState<DirectoryItem[]>([])
  const [flows, setFlows] = useState<CashFlow[]>([])
  const [days, setDays] = useState<CalendarDay[]>([])
  const [selectedDay, setSelectedDay] = useState<CalendarDay | null>(null)
  const [message, setMessage] = useState('')
  const [registers, setRegisters] = useState<PaymentRegister[]>([])
  const [registryError, setRegistryError] = useState('')
  const loader = useRef<ReturnType<typeof createCalendarLoader> | null>(null)
  if (!loader.current) {
    const clear = () => { setDays([]); setSelectedDay(null) }
    loader.current = createCalendarLoader(paymentCalendarApi, {
      clear,
      invalid: () => { clear(); setMessage('Укажите корректный период календаря.') },
      loaded: ({ accounts, counterparties, categories, users, flows, days }) => {
        setAccounts(accounts); setCounterparties(counterparties); setCategories(categories)
        setUsers(users); setFlows(flows); setDays(days)
      },
      failed: () => setMessage('Не удалось загрузить данные. Проверьте подключение и права доступа.'),
    })
  }

  const session = useRef<ReturnType<typeof createSessionRequests> | null>(null)
  if (!session.current) {
    session.current = createSessionRequests(paymentCalendarApi.getRegisters, {
      clear: () => {
        loader.current?.invalidate()
        setUsers([]); setAccounts([]); setCounterparties([]); setCategories([])
        setFlows([]); setDays([]); setSelectedDay(null); setRegisters([]); setRegistryError(''); setDraggedId(null); setMessage('')
        setLogin((state) => ({ ...state, loading: false, error: '' }))
        setAccountId('all'); setCategoryId('all'); setCounterpartyId('all'); setStatus('all'); setOnlyGaps(false)
      },
      loaded: (items) => { setRegisters(items); setRegistryError('') },
      failed: () => { setRegisters([]); setRegistryError('Не удалось загрузить реестры. Проверьте права доступа и подключение к API.') },
    })
  }

  const availablePages = useMemo(() => user ? rolePages[user.role] : [], [user])
  const payments = useMemo(() => flows.filter((flow) => flow.type === 'payment'), [flows])
  const receipts = useMemo(() => flows.filter((flow) => flow.type === 'income'), [flows])
  const visibleDays = useMemo(() => {
    const filtered = days.map((day) => ({ ...day, flows: day.flows.filter((flow) => (categoryId === 'all' || flow.categoryId === categoryId) && (counterpartyId === 'all' || flow.counterpartyId === counterpartyId) && (status === 'all' || flow.status === status)) }))
    return onlyGaps ? filtered.filter((day) => day.hasGap) : filtered
  }, [categoryId, counterpartyId, days, onlyGaps, status])
  const nearestGap = days.find((day) => day.hasGap)
  const monthEnd = days.at(-1)?.endBalanceKopecks ?? 0
  const approvedPayments = useMemo(() => payments.filter((flow) => flow.status === 'approved'), [payments])
  const needsApproval = useMemo(() => payments.filter((flow) => flow.status === 'approval'), [payments])
  const approvalLog = useMemo(() => payments.flatMap((payment) => payment.approvals ?? []).sort((a, b) => b.date.localeCompare(a.date)), [payments])
  const draggedFlow = flows.find((flow) => flow.id === draggedId)

  const calendarReload = useRef<ReturnType<typeof createCalendarReload> | null>(null)
  if (!calendarReload.current) {
    calendarReload.current = createCalendarReload(loader.current!, { accountId, customEnd, customStart, period, periodMode, weekStart, isAdmin: user?.role === 'admin' })
  }
  useLayoutEffect(() => {
    calendarReload.current!.update({ accountId, customEnd, customStart, period, periodMode, weekStart, isAdmin: user?.role === 'admin' })
  }, [accountId, customEnd, customStart, period, periodMode, weekStart, user])
  const reload = useCallback(() => { void calendarReload.current!.load() }, [])

  useEffect(() => paymentCalendarApi.watchExternalSession(() => {
    session.current!.change()
    setUser(null)
    setMessage('Сессия изменена в другой вкладке. Войдите снова.')
  }), [])

  useEffect(() => {
    const isCurrent = session.current!.capture()
    paymentCalendarApi.restoreSession().then((nextUser) => {
      if (!isCurrent()) return
      session.current!.change(); setUser(nextUser); setPage(roleHome[nextUser.role]); setMessage(`Сессия восстановлена: ${nextUser.name}`)
    }).catch(() => undefined)
    return () => { loader.current?.invalidate(); session.current?.invalidate() }
  }, [])
  useEffect(() => {
    const move = (event: DragEvent) => { if (draggedId) setDragPoint({ x: event.clientX, y: event.clientY }) }
    const clear = () => setDraggedId(null)
    window.addEventListener('dragover', move)
    window.addEventListener('dragend', clear)
    return () => { window.removeEventListener('dragover', move); window.removeEventListener('dragend', clear) }
  }, [draggedId])
  useEffect(() => { if (user) reload() }, [user, accountId, customEnd, customStart, period, periodMode, weekStart, reload])
  const reloadRegisters = useCallback(() => { void session.current!.loadRegisters() }, [])
  useEffect(() => { if (user && page === 'register') reloadRegisters() }, [user, page, reloadRegisters])
  useEffect(() => { if (user && !availablePages.includes(page)) setPage(availablePages[0]) }, [availablePages, page, user])

  const submitLogin = (event: React.FormEvent) => {
    event.preventDefault()
    session.current!.invalidate()
    setLogin((state) => ({ ...state, loading: true, error: '' }))
    const isCurrent = session.current!.capture()
    paymentCalendarApi.login(login.email, login.password)
      .then((nextUser) => { if (isCurrent()) { session.current!.change(); setUser(nextUser); setPage(roleHome[nextUser.role]); setMessage(`Вход выполнен: ${nextUser.name}`); setLogin((state) => ({ ...state, loading: false })) } })
      .catch(() => { if (isCurrent()) setLogin((state) => ({ ...state, loading: false, error: 'Не удалось войти. Проверьте логин, пароль и доступность API.' })) })
  }

  const movePayment = (date: string) => {
    const dragged = flows.find((flow) => flow.id === draggedId)
    if (!dragged || !canMovePayment(user?.role, dragged.type, dragged.status)) return
    setDraggedId(null)
    const isCurrent = session.current!.capture()
    paymentCalendarApi.moveFlow(dragged.id, date)
      .then(() => { if (isCurrent()) { setMessage(`Платёж перенесён на ${shortDate(date)}`); reload() } })
      .catch(() => { if (isCurrent()) { setMessage('Не удалось перенести платёж. Обновляем данные с сервера.'); reload() } })
  }

  const runForSession = <T,>(request: Promise<T>, success: (value: T) => void, failure: (error: unknown) => void) => {
    const isCurrent = session.current!.capture()
    return request.then((value) => { if (isCurrent()) success(value) }).catch((error: unknown) => { if (isCurrent()) failure(error) })
  }
  const setPaymentStatus = (id: string, nextStatus: PaymentStatus, comment = '') => runForSession(paymentCalendarApi.setStatus(id, nextStatus, comment), () => { setMessage(`Статус: ${statusLabel[nextStatus]}`); reload() }, () => setMessage('Не удалось изменить статус заявки'))
  const createFlow = async (draft: FlowDraft): Promise<boolean> => {
    const isCurrent = session.current!.capture()
    try {
      await paymentCalendarApi.createFlow(draft)
      if (!isCurrent()) return false
      setMessage(draft.type === 'income' ? 'Поступление создано' : 'Заявка создана')
      reload()
      return true
    } catch {
      if (isCurrent()) setMessage('Не удалось создать движение')
      return false
    }
  }
  const createRegistry = (registryAccountId: string, date: string) => runForSession(paymentCalendarApi.createRegistry(registryAccountId, date), () => { setMessage('Реестр сформирован'); reload(); reloadRegisters() }, (error) => setMessage(error instanceof Error ? error.message : 'Не удалось сформировать реестр.'))
  const markPaid = (id: string) => runForSession(paymentCalendarApi.markRegistryPaid(id), () => { setMessage('Демо: статус реестра отмечен как оплаченный. Реальный платёж не выполнялся.'); reload(); reloadRegisters() }, () => setMessage('Не удалось отметить реестр как оплаченный'))
  const exportRegistry = (id: string) => runForSession(paymentCalendarApi.exportRegistry(id), (file) => download(`registry-${id}.csv`, file), () => setMessage('Не удалось выгрузить реестр'))
  const autoLogin = (nextUser: User) => { session.current!.change(); setUser(nextUser); setPage(roleHome[nextUser.role]); setMessage(`Вход выполнен: ${nextUser.name}`) }
  const logout = () => { session.current!.change(); const isCurrent = session.current!.capture(); paymentCalendarApi.logout().catch(() => { if (isCurrent()) setMessage('Не удалось завершить серверную сессию.') }); setUser(null) }
  const createUser = async (draft: { name: string; email: string; password: string; role: User['role'] }) => {
    const isCurrent = session.current!.capture()
    await paymentCalendarApi.createUser(draft)
    if (!isCurrent()) return
    const nextUsers = await paymentCalendarApi.getUsers()
    if (!isCurrent()) return
    setUsers(nextUsers)
    setMessage('Пользователь создан')
  }

  return { page, setPage, accountId, setAccountId, period, setPeriod, onlyGaps, setOnlyGaps, categoryId, setCategoryId, counterpartyId, setCounterpartyId, status, setStatus, periodMode, setPeriodMode, weekStart, setWeekStart, customStart, setCustomStart, customEnd, setCustomEnd, draggedId, setDraggedId, dragPoint, setDragPoint, user, login, setLogin, users, accounts, counterparties, categories, flows, days, selectedDay, setSelectedDay, message, setMessage, availablePages, payments, receipts, visibleDays, nearestGap, monthEnd, approvedPayments, needsApproval, approvalLog, draggedFlow, reload, submitLogin, autoLogin, logout, movePayment, setPaymentStatus, createFlow, createRegistry, registers, registryError, markPaid, exportRegistry, createUser }
}
