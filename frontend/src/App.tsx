import { useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react'
import './App.css'
import './operations-pages.css'
import { type Account, type CashFlow, type DirectoryItem, type FlowDraft, type PaymentStatus, type PaymentRegister, type User, paymentCalendarApi } from './apiFacade'
import { moneyKopecks, shortDate } from './format'
import { parseMoney } from './parseMoney'
import { canMovePayment } from './paymentMovement'
import { PaymentHistory } from './PaymentHistory'
import { formatKopecks, sumKopecks } from './registerMoney'
import { type LoginState, type Page, pageIcon, pageLabel, roleLabel, statusLabel, usePaymentCalendar } from './usePaymentCalendar'

function App() {
  const calendar = usePaymentCalendar()
  const [newDate, setNewDate] = useState<string | null>(null)
  const formRevision = useRef(0)
  const openNew = (date: string) => { formRevision.current++; setNewDate(date) }
  const closeNew = (revision: number) => { if (formRevision.current === revision) { formRevision.current++; setNewDate(null) } }
  const currentForm = formRevision.current
  const { selectedDay, setSelectedDay } = calendar
  useEffect(() => { if (!calendar.user) { formRevision.current++; setNewDate(null) } }, [calendar.user])
  useEffect(() => {
    if (!newDate && !selectedDay) return
    const closeTopDialog = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (newDate) closeNew(currentForm)
      else setSelectedDay(null)
    }
    window.addEventListener('keydown', closeTopDialog)
    return () => window.removeEventListener('keydown', closeTopDialog)
  }, [newDate, currentForm, selectedDay, setSelectedDay])
  const nameOf = (items: DirectoryItem[], id: string) => items.find((item) => item.id === id)?.name ?? id
  const accountName = (id: string) => calendar.accounts.find((account) => account.id === id)?.name ?? id
  const canCreate = ['initiator', 'treasurer', 'admin'].includes(calendar.user?.role ?? '')
  const canMove = (flow: CashFlow) => canMovePayment(calendar.user?.role, flow.type, flow.status)

  return <main className={`appShell operationsShell${calendar.user && calendar.page === 'calendar' ? ' calendarShell' : ''}`}>
    {calendar.user && <LogoMenu page={calendar.page} pages={calendar.availablePages} user={calendar.user} onPage={calendar.setPage} onLogout={calendar.logout} />}

    <section className="workspace">
      {calendar.user && <header className="topbar"><div><span className="eyebrow">Финансовое планирование</span><h1>{pageLabel[calendar.page]}</h1><p>{calendar.user.name} · {roleLabel[calendar.user.role]}</p></div><div className="liveStatus"><span /> Данные API</div></header>}

      {!calendar.user && <LoginScreen login={calendar.login} setLogin={calendar.setLogin} onSubmit={calendar.submitLogin} />}
      {calendar.user && calendar.page === 'calendar' && <><p>Прогноз учитывает согласованные, включённые в реестр и оплаченные платежи. Фильтры статуса, статьи и контрагента меняют только список движений.</p><section className="calendar">{calendar.visibleDays.map((day) => <article className={day.hasGap ? 'day gap' : 'day'} key={day.date} onClick={() => calendar.setSelectedDay(day)} onDragOver={(e) => e.preventDefault()} onDrop={() => calendar.movePayment(day.date)}><span className="dayTop"><button type="button" aria-label={`Открыть день ${shortDate(day.date)}`} style={{ background: 'transparent', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }}><strong>{shortDate(day.date)}</strong></button><span>{day.hasGap && <b>Разрыв</b>}{canCreate && <button className="iconButton miniIcon plusButton" title="Новая заявка на этот день" aria-label="Новая заявка на этот день" onClick={(e) => { e.stopPropagation(); openNew(day.date) }}><i className="fa-solid fa-plus" /></button>}</span></span><Metric label="Приход" value={moneyKopecks(day.incomeKopecks)} tone="positive" /><Metric label="Расход" value={moneyKopecks(day.outcomeKopecks)} tone="negative" /><Metric label="Остаток" value={moneyKopecks(day.endBalanceKopecks)} tone={day.endBalanceKopecks < 0 ? 'negative' : ''} /><div className="flowContainer">{day.flows.length === 0 ? <span className="placeholder">Нет движений.</span> : <ul>{day.flows.slice(0, 4).map((flow) => <li draggable={canMove(flow)} key={flow.id} onDragStart={(e) => { if (!canMove(flow)) return; e.stopPropagation(); calendar.setDraggedId(flow.id); calendar.setDragPoint({ x: e.clientX, y: e.clientY }) }} className={flow.type}>{flow.type === 'income' ? '+' : canMove(flow) ? '↕' : '•'} {nameOf(calendar.counterparties, flow.counterpartyId)} · {moneyKopecks(flow.amountKopecks)}</li>)}{day.flows.length > 4 && <li className="moreFlow">+{day.flows.length - 4} ещё</li>}</ul>}</div></article>)}</section></>}
      {calendar.user && calendar.page === 'approvals' && <Approvals flows={calendar.needsApproval} counterparties={calendar.counterparties} approvalLog={calendar.approvalLog} onStatus={calendar.setPaymentStatus} />}
      {calendar.user && calendar.page === 'requests' && <FlowList title="Заявки" flows={calendar.payments} counterparties={calendar.counterparties} onSubmit={calendar.setPaymentStatus} canSubmit={calendar.user.role === 'initiator' || calendar.user.role === 'treasurer'} />}
      {calendar.user && (calendar.page === 'requests' || calendar.page === 'approvals' || calendar.page === 'admin') && <PaymentHistory key={calendar.user.id} />}
      {calendar.user && calendar.page === 'receipts' && <FlowList title="Поступления" flows={calendar.receipts} counterparties={calendar.counterparties} />}
      {calendar.user && calendar.page === 'register' && <Register approvedPayments={calendar.approvedPayments} counterparties={calendar.counterparties} registers={calendar.registers} error={calendar.registryError} accounts={calendar.accounts} onCreate={calendar.createRegistry} onExport={calendar.exportRegistry} onPaid={calendar.markPaid} />}
      {calendar.user && calendar.page === 'admin' && <Admin users={calendar.users} accounts={calendar.accounts} counterparties={calendar.counterparties} categories={calendar.categories} onCreateUser={calendar.createUser} onReload={calendar.reload} />}
      {calendar.message && <p role="status" className="panel">{calendar.message}</p>}
    </section>

    {calendar.selectedDay && <div className="modalBackdrop" onClick={() => calendar.setSelectedDay(null)}><section className="modal" role="dialog" aria-modal="true" aria-label={`Движения за ${shortDate(calendar.selectedDay.date)}`} onClick={(e) => e.stopPropagation()} onDragOver={(e) => e.preventDefault()} onDrop={() => calendar.movePayment(calendar.selectedDay!.date)}><header><h2>{shortDate(calendar.selectedDay.date)}</h2><div className="actions">{canCreate && <button className="iconButton plusButton" title="Новая заявка на этот день" aria-label="Новая заявка на этот день" onClick={() => openNew(calendar.selectedDay!.date)}><i className="fa-solid fa-plus" /></button>}<button className="iconButton" title="Закрыть" aria-label="Закрыть" onClick={() => calendar.setSelectedDay(null)}><i className="fa-solid fa-xmark" /></button></div></header>{calendar.selectedDay.flows.length === 0 ? <p>Движений нет.</p> : calendar.selectedDay.flows.map((flow) => <div className="flowCard" draggable={canMove(flow)} onDragStart={(e) => { if (!canMove(flow)) return; calendar.setDraggedId(flow.id); calendar.setDragPoint({ x: e.clientX, y: e.clientY }) }} key={flow.id}><span>{nameOf(calendar.categories, flow.categoryId)} · {nameOf(calendar.counterparties, flow.counterpartyId)}</span><strong className={flow.type === 'income' ? 'positive' : 'negative'}>{flow.type === 'income' ? '+' : '-'} {moneyKopecks(flow.amountKopecks)}</strong><small>{accountName(flow.accountId)} · {flow.purpose}{flow.status ? ` · ${statusLabel[flow.status]}` : ''}</small></div>)}</section></div>}
    {calendar.user && newDate && <NewFlowModal date={newDate} accounts={calendar.accounts} counterparties={calendar.counterparties} categories={calendar.categories} key={currentForm} onClose={() => closeNew(currentForm)} onSubmit={calendar.createFlow} />}
    {calendar.user && calendar.page === 'calendar' && <CalendarSettings calendar={calendar} dialogAbove={!!newDate || !!calendar.selectedDay} />}
    {calendar.draggedFlow && <div className="dragPreview" style={{ left: calendar.dragPoint.x + 14, top: calendar.dragPoint.y + 14 }}><strong>{nameOf(calendar.counterparties, calendar.draggedFlow.counterpartyId)}</strong><span>{moneyKopecks(calendar.draggedFlow.amountKopecks)}</span></div>}
  </main>
}

function LogoMenu({ page, pages, user, onPage, onLogout }: { page: Page; pages: Page[]; user: User; onPage: Dispatch<SetStateAction<Page>>; onLogout: () => void }) {
  const [open, setOpen] = useState(false)
  return <aside className={open ? 'logoMenu open' : 'logoMenu'}><div className="logoTrigger operationsBrand"><i className="fa-solid fa-wallet" aria-hidden="true" /><span>FinFlow</span></div><button className="logoTrigger operationsMenuTrigger" type="button" aria-expanded={open} aria-controls="primary-navigation" aria-label={open ? 'Закрыть меню' : 'Открыть меню'} onClick={() => setOpen((v) => !v)}><i className="fa-solid fa-wallet" aria-hidden="true" /><span>FinFlow</span></button><nav id="primary-navigation" aria-label="Основное меню">{pages.map((item) => <button className={page === item ? 'active' : ''} key={item} title={pageLabel[item]} aria-current={page === item ? 'page' : undefined} onClick={() => { onPage(item); setOpen(false) }}><i className={`fa-solid ${pageIcon[item]}`} aria-hidden="true" /><span>{pageLabel[item]}</span></button>)}<button className="logoutButton" title="Выйти" aria-label={`Выйти: ${user.name}`} onClick={onLogout}><i className="fa-solid fa-right-from-bracket" aria-hidden="true" /><span>{user.name}</span></button></nav></aside>
}

function CalendarSettings({ calendar, dialogAbove }: { calendar: ReturnType<typeof usePaymentCalendar>; dialogAbove: boolean }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open || dialogAbove) return
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) setOpen(false) }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open, dialogAbove])
  let approvedTotal = 'Недоступно'
  try { approvedTotal = moneyKopecks(sumKopecks(calendar.approvedPayments.map((flow) => flow.amountKopecks))) } catch { /* Unsafe totals must not be displayed. */ }
  return <><button className="summaryTrigger" aria-expanded={open} onClick={() => setOpen(true)}><i className="fa-solid fa-sliders" /><span>Настройки</span></button>{open && <div className="modalBackdrop settingsBackdrop" onClick={() => setOpen(false)}><section className="settingsModal" role="dialog" aria-modal="true" aria-label="Настройки календаря" onClick={(e) => e.stopPropagation()}><header><div><span className="eyebrow">Параметры отображения</span><h2>Настройки календаря</h2></div><button className="iconButton" title="Закрыть" aria-label="Закрыть" onClick={() => setOpen(false)}><i className="fa-solid fa-xmark" /></button></header><div className="settingsLayout"><section className="settingsSection filterSection"><h3><i className="fa-solid fa-filter" /> Фильтры</h3><p>Статья, контрагент и статус фильтруют список движений; суммы и остатки показывают полный прогноз выбранного счёта.</p><div className="toolGrid compact"><label>Счёт<select value={calendar.accountId} onChange={(e) => calendar.setAccountId(e.target.value)}><option value="all">Все счета</option>{calendar.accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label><label>Горизонт<select value={calendar.periodMode} onChange={(e) => calendar.setPeriodMode(e.target.value as typeof calendar.periodMode)}><option value="week">Неделя</option><option value="month">Месяц</option><option value="custom">Период</option></select></label>{calendar.periodMode === 'week' && <label>Начало недели<input type="date" value={calendar.weekStart} onChange={(e) => calendar.setWeekStart(e.target.value)} /></label>}{calendar.periodMode === 'month' && <label>Месяц<input type="month" value={calendar.period} onChange={(e) => calendar.setPeriod(e.target.value)} /></label>}{calendar.periodMode === 'custom' && <><label>С<input type="date" value={calendar.customStart} onChange={(e) => calendar.setCustomStart(e.target.value)} /></label><label>По<input type="date" value={calendar.customEnd} onChange={(e) => calendar.setCustomEnd(e.target.value)} /></label></>}<label>Статья<select value={calendar.categoryId} onChange={(e) => calendar.setCategoryId(e.target.value)}><option value="all">Все статьи</option>{calendar.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Контрагент<select value={calendar.counterpartyId} onChange={(e) => calendar.setCounterpartyId(e.target.value)}><option value="all">Все контрагенты</option>{calendar.counterparties.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Статус<select value={calendar.status} onChange={(e) => calendar.setStatus(e.target.value)}><option value="all">Все статусы</option>{Object.entries(statusLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div><button className={calendar.onlyGaps ? 'filterToggle active' : 'filterToggle'} onClick={() => calendar.setOnlyGaps((v) => !v)}><i className="fa-solid fa-triangle-exclamation" /><span>Только кассовые разрывы</span><i className={`fa-solid ${calendar.onlyGaps ? 'fa-toggle-on' : 'fa-toggle-off'}`} /></button></section><section className="settingsSection"><h3><i className="fa-solid fa-chart-simple" /> Итоги периода</h3><div className="miniStats"><span><i className="fa-solid fa-wallet" /> Остаток <b>{moneyKopecks(calendar.monthEnd)}</b></span><span><i className="fa-solid fa-bolt" /> Ближайший разрыв <b>{calendar.nearestGap ? shortDate(calendar.nearestGap.date) : 'нет'}</b></span><span><i className="fa-solid fa-money-bill-transfer" /> К оплате <b>{approvedTotal}</b></span></div></section></div><footer><span>Изменения применяются сразу</span><button className="button primary" onClick={() => setOpen(false)}>Готово</button></footer></section></div>}</>
}

function LoginScreen({ login, setLogin, onSubmit }: { login: LoginState; setLogin: Dispatch<SetStateAction<LoginState>>; onSubmit: (event: FormEvent) => void }) {
  const [debugUsers, setDebugUsers] = useState<User[]>([])
  const [debugOpen, setDebugOpen] = useState(false)
  const [debugError, setDebugError] = useState('')
  const debugEnabled = import.meta.env.DEV || import.meta.env.VITE_DEBUG_MENU === 'true'
  useEffect(() => {
    if (!debugEnabled) return
    paymentCalendarApi.getDebugUsers()
      .then((users) => { setDebugUsers(users); setDebugError(users.length === 0 ? 'В базе пока нет пользователей.' : '') })
      .catch(() => setDebugError('Backend недоступен или APP_DEBUG выключен.'))
  }, [debugEnabled])
  const debugLogin = async (user: User) => { await paymentCalendarApi.debugLogin(user.id); window.location.reload() }
  return <section className="loginScreen"><form className="loginCard" onSubmit={onSubmit}><i className="fa-solid fa-building-columns loginIcon" /><h2>Вход в систему</h2><p>Введите учётные данные.</p><label>Email<input autoFocus required type="email" value={login.email} onChange={(e) => setLogin((state) => ({ ...state, email: e.target.value }))} /></label><label>Пароль<input required type="password" value={login.password} onChange={(e) => setLogin((state) => ({ ...state, password: e.target.value }))} /></label>{login.error && <div className="formError">{login.error}</div>}<button className="button primary wide" disabled={login.loading}>{login.loading ? 'Входим…' : 'Войти'}</button></form>{debugEnabled && <aside className={debugOpen ? 'debugMenu open' : 'debugMenu'}><button className="debugTrigger" type="button" onClick={() => setDebugOpen((value) => !value)}><i className="fa-solid fa-code" /><span>Debug login</span></button>{debugOpen && <div className="debugUsers">{debugError && <p className="debugError"><i className="fa-solid fa-circle-exclamation" />{debugError}</p>}{debugUsers.map((user) => <button type="button" key={user.id} onClick={() => debugLogin(user)}><i className={`fa-solid ${user.role === 'admin' ? 'fa-shield-halved' : user.role === 'manager' ? 'fa-user-tie' : user.role === 'treasurer' ? 'fa-vault' : 'fa-user-pen'}`} /><span>{roleLabel[user.role]}<small>{user.name}{user.email && <> &middot; {user.email}</>}</small></span></button>)}</div>}</aside>}</section>
}
function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) { return <span className="metric"><small>{label}</small><em className={tone}>{value}</em></span> }
function Approvals({ flows, counterparties, approvalLog, onStatus }: { flows: CashFlow[]; counterparties: DirectoryItem[]; approvalLog: { paymentId: string; decision: PaymentStatus; comment: string; date: string }[]; onStatus: (id: string, status: PaymentStatus, comment?: string) => void }) {
  const [comments, setComments] = useState<Record<string, string>>({})
  const nameOf = (id: string) => counterparties.find((item) => item.id === id)?.name ?? id
  return <section className="operationsContent approvalWorkspace" aria-label="Согласование платежей">
    <div className="approvalQueue"><header className="operationsSectionHead"><div><h2>Ожидают решения <span className="registerCount">{flows.length}</span></h2><p>Проверьте назначение и сумму заявки перед решением.</p></div></header>
      {flows.length === 0 ? <Empty title="Нет заявок на согласование" /> : flows.map((flow) => <article className="panel card approvalItem" key={flow.id}>
        <div className="approvalItemHead"><div><h3>{nameOf(flow.counterpartyId)}</h3><p>{flow.purpose || 'Назначение не указано'}</p></div><strong>{moneyKopecks(flow.amountKopecks)}</strong></div>
        <div className="approvalMeta"><span>Дата платежа: {shortDate(flow.date)}</span><span className="registerStatus">{flow.status ? statusLabel[flow.status] : 'На согласовании'}</span></div>
        <label>Комментарий к решению<input value={comments[flow.id] ?? ''} onChange={(e) => setComments((state) => ({ ...state, [flow.id]: e.target.value }))} /></label>
        <div className="actions"><button className="button primary" type="button" onClick={() => onStatus(flow.id, 'approved', comments[flow.id])}>Утвердить</button><button className="button danger" type="button" onClick={() => onStatus(flow.id, 'rejected', comments[flow.id])}>Отклонить</button></div>
      </article>)}
    </div><aside className="panel card approvalHistory"><h2>Журнал согласований <span className="registerCount">{approvalLog.length}</span></h2><p>Принятые решения и комментарии.</p>{approvalLog.length === 0 ? <p>Решений пока нет.</p> : <ol className="approvalHistoryList">{approvalLog.map((row, index) => <li key={`${row.paymentId}-${row.date}-${index}`}><div><strong>Заявка {row.paymentId}</strong><span className="registerStatus">{statusLabel[row.decision]}</span></div><small>{row.date}</small><p>{row.comment || 'Без комментария'}</p></li>)}</ol>}</aside>
  </section>
}
function FlowList({ title, flows, counterparties, onSubmit, canSubmit }: { title: string; flows: CashFlow[]; counterparties: DirectoryItem[]; onSubmit?: (id: string, status: PaymentStatus) => void; canSubmit?: boolean }) {
  return <section className="operationsContent"><article className="panel card operationsList" aria-label={title}><header className="operationsSectionHead"><div><h2>{title} <span className="registerCount">{flows.length}</span></h2><p>Создавайте движения кнопкой «+» в календаре.</p></div></header>
    {flows.length === 0 ? <p className="operationsEmpty">Записей пока нет. Добавьте движение в календаре.</p> : <div className="registerTableWrap"><table className="registerTable operationsTable"><thead><tr><th scope="col">Контрагент / назначение</th><th scope="col">Дата</th><th scope="col">Статус</th><th scope="col">Сумма</th>{canSubmit && <th scope="col">Действие</th>}</tr></thead><tbody>{flows.map((flow) => <tr key={flow.id}><td><strong>{counterparties.find((item) => item.id === flow.counterpartyId)?.name ?? flow.counterpartyId}</strong><small>{flow.type === 'payment' ? `№ ${flow.id} · ` : ''}{flow.purpose || 'Назначение не указано'}</small></td><td>{shortDate(flow.date)}</td><td>{flow.status ? <span className={`registerStatus status-${flow.status}`}>{statusLabel[flow.status]}</span> : '—'}</td><td>{moneyKopecks(flow.amountKopecks)}</td>{canSubmit && <td>{flow.status === 'draft' && <button className="button" type="button" onClick={() => onSubmit?.(flow.id, 'approval')}>На согласование</button>}</td>}</tr>)}</tbody></table></div>}
  </article></section>
}
function Register({ approvedPayments, counterparties, registers, error, accounts, onCreate, onExport, onPaid }: { approvedPayments: CashFlow[]; counterparties: DirectoryItem[]; registers: PaymentRegister[]; error: string; accounts: Account[]; onCreate: (accountId: string, date: string) => void; onExport: (id: string) => void; onPaid: (id: string) => void }) {
  const [accountId, setAccountId] = useState('')
  const [date, setDate] = useState(() => new Date().toLocaleDateString('sv-SE'))
  useEffect(() => { if (!accountId && accounts[0]) setAccountId(accounts[0].id) }, [accountId, accounts])
  const scoped = approvedPayments.filter((flow) => flow.accountId === accountId && flow.date === date)
  let total: number | null = null
  try { total = sumKopecks(scoped.map((flow) => flow.amountKopecks)) } catch { /* Reject invalid data instead of showing an incorrect total. */ }
  return <section className="registerWorkspace" aria-label="Реестры платежей">
    <div className="registerMain">
      <section className="panel card registerCreate" aria-labelledby="register-create-title">
        <h2 id="register-create-title">Сформировать реестр</h2>
        <p>Выберите счёт и дату исполнения платежей.</p>
        <form className="registerForm" onSubmit={(event) => { event.preventDefault(); if (accountId && date && scoped.length > 0 && total !== null) onCreate(accountId, date) }}>
          <label>Счёт списания<select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Выберите счёт</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></label>
          <label>Дата платежа<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <button className="button primary" type="submit" disabled={!accountId || !date || scoped.length === 0 || total === null}>Сформировать реестр</button>
        </form>
        {total === null && <p className="formError" role="alert">Некорректная или слишком большая сумма реестра.</p>}
        <p className="registerNote">Согласованных платежей: <strong>{scoped.length}</strong> на сумму <strong>{total === null ? 'Недоступно' : formatKopecks(total)}</strong>. Сервер включает все заявки выбранного счёта и даты, если планового остатка хватает на все; частичный отбор не выполняется.</p>
      </section>
      <section className="panel card registerPayments" aria-labelledby="register-payments-title">
        <h2 id="register-payments-title">Согласованные платежи <span className="registerCount">{scoped.length}</span></h2>
        <p>Ожидают включения в реестр по выбранным счёту и дате.</p>
        {scoped.length === 0 ? <p>Нет согласованных платежей для выбранных счёта и даты.</p> : <><div className="registerTableWrap"><table className="registerTable"><thead><tr><th scope="col">Контрагент / назначение</th><th scope="col">Дата платежа</th><th scope="col">Статус</th><th scope="col">Сумма</th></tr></thead><tbody>{scoped.map((flow) => <tr key={flow.id}><td><strong>{counterparties.find((item) => item.id === flow.counterpartyId)?.name ?? flow.counterpartyId}</strong><small>{flow.type === 'payment' ? `№ ${flow.id} · ` : ''}{flow.purpose || 'Назначение не указано'}</small></td><td>{shortDate(flow.date)}</td><td><span className="registerStatus">{flow.status ? statusLabel[flow.status] : 'Согласован'}</span></td><td>{Number.isSafeInteger(flow.amountKopecks) && flow.amountKopecks >= 0 ? formatKopecks(flow.amountKopecks) : 'Недоступно'}</td></tr>)}</tbody></table></div><div className="registerTableFooter"><span>Всего платежей: {scoped.length}</span><strong>{total === null ? 'Недоступно' : formatKopecks(total)}</strong></div></>}
      </section>
    </div>
    <aside className="panel card registerAside" aria-labelledby="register-list-title">
      <h2 id="register-list-title">Сформированные реестры</h2>
      <p>Выгрузите CSV или отметьте реестр оплаченным.</p>
      {error && <p className="formError" role="alert">{error}</p>}
      {registers.length === 0 ? <p>Реестров пока нет.</p> : registers.map((register) => <article className="registerItem" key={register.id}>
        <header className="registerItemHead"><strong>Реестр № {register.id}</strong><span className="registerStatus">{register.status === 'paid' ? 'Отмечен оплаченным' : 'Не оплачен'}</span><p>{shortDate(register.date)}</p></header>
        <div className="registerItemBody"><p>Заявок: {register.paymentIds.length}</p><strong>{formatKopecks(register.totalKopecks)}</strong><p>Демо-оплата меняет статус, но не отправляет платёж в банк.</p><div className="actions"><button className="button" type="button" onClick={() => onExport(register.id)}>Выгрузить CSV</button>{register.status !== 'paid' && <button className="button" type="button" onClick={() => { if (window.confirm('Демо: отметить реестр оплаченным? Реальный банковский платёж не выполняется.')) onPaid(register.id) }}>Демо: отметить оплаченным</button>}</div></div>
      </article>)}
    </aside>
  </section>
}
function Admin({ users, accounts, counterparties, categories, onCreateUser, onReload }: { users: User[]; accounts: Account[]; counterparties: DirectoryItem[]; categories: DirectoryItem[]; onCreateUser: (draft: { name: string; email: string; password: string; role: User['role'] }) => Promise<void>; onReload: () => void }) {
  const [entity, setEntity] = useState<'users' | 'accounts' | 'counterparties' | 'categories'>('users')
  const [draft, setDraft] = useState({ name: '', email: '', password: '', role: 'initiator' as User['role'] })
  const [record, setRecord] = useState({ name: '', detail: '', type: 'payment' as 'payment' | 'income' })
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => { event.preventDefault(); setError(''); let openingBalanceKopecks = 0; if (entity === 'accounts') { try { openingBalanceKopecks = parseMoney(record.detail, 0) } catch (error) { setError(error instanceof Error ? error.message : 'Некорректная сумма'); return } } try { if (entity === 'users') await onCreateUser(draft); else if (entity === 'accounts') await paymentCalendarApi.createAccount({ name: record.name, openingBalanceKopecks }); else if (entity === 'counterparties') await paymentCalendarApi.createCounterparty({ name: record.name, inn: record.detail }); else await paymentCalendarApi.createCategory({ name: record.name, type: record.type }); setDraft({ name: '', email: '', password: '', role: 'initiator' }); setRecord({ name: '', detail: '', type: 'payment' }); onReload() } catch { setError('Не удалось сохранить запись') } }
  const rows = entity === 'users' ? users.map((u) => `${u.name} · ${roleLabel[u.role]} · ${u.email}`) : entity === 'accounts' ? accounts.map((a) => `${a.name} · ${moneyKopecks(a.openingBalanceKopecks)}`) : entity === 'counterparties' ? counterparties.map((i) => `${i.name} · ${i.details || 'без ИНН'}`) : categories.map((i) => `${i.name} · ${i.type === 'income' ? 'поступление' : 'платёж'}`)
  return <section className="databaseWorkspace"><nav className="databaseTabs" aria-label="Разделы справочников">{([['users','fa-users','Пользователи'],['accounts','fa-building-columns','Счета'],['counterparties','fa-handshake','Контрагенты'],['categories','fa-tags','Статьи']] as const).map(([value, icon, label]) => <button className={entity === value ? 'active' : ''} key={value} type="button" aria-pressed={entity === value} onClick={() => setEntity(value)}><i className={`fa-solid ${icon}`} />{label}<b>{value === 'users' ? users.length : value === 'accounts' ? accounts.length : value === 'counterparties' ? counterparties.length : categories.length}</b></button>)}</nav><div className="adminGrid"><form className="panel formGrid databaseForm" onSubmit={submit}><span className="eyebrow">Новая запись</span><h2>{entity === 'users' ? 'Пользователь' : entity === 'accounts' ? 'Банковский счёт' : entity === 'counterparties' ? 'Контрагент' : 'Статья движения'}</h2><label>Название / имя<input required value={entity === 'users' ? draft.name : record.name} onChange={(e) => entity === 'users' ? setDraft({ ...draft, name: e.target.value }) : setRecord({ ...record, name: e.target.value })} /></label>{entity === 'users' ? <><label>Email<input required type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} /></label><label>Пароль<input required minLength={8} type="password" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} /></label><label>Роль<select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as User['role'] })}>{Object.entries(roleLabel).filter(([value]) => value !== 'treasurer').map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></> : entity === 'categories' ? <label>Тип<select value={record.type} onChange={(e) => setRecord({ ...record, type: e.target.value as 'payment' | 'income' })}><option value="payment">Платёж</option><option value="income">Поступление</option></select></label> : <label>{entity === 'accounts' ? 'Начальный остаток' : 'ИНН'}<input required={entity !== 'accounts'} type="text" inputMode={entity === 'accounts' ? 'decimal' : undefined} value={record.detail} onChange={(e) => { setRecord({ ...record, detail: e.target.value }); setError('') }} /></label>}{error && <div className="formError">{error}</div>}<button className="button primary"><i className="fa-solid fa-plus" /> Добавить запись</button></form><article className="panel databaseTable"><header><div><span className="eyebrow">База данных</span><h2>Записи</h2></div><button className="iconButton" onClick={onReload}><i className="fa-solid fa-rotate" /></button></header>{rows.length === 0 ? <Empty title="Записей пока нет" /> : rows.map((row) => <p key={row}><i className="fa-solid fa-database" />{row}</p>)}</article></div></section>
}
function Empty({ title }: { title: string }) { return <section className="panel empty"><h2>{title}</h2><p>Ничего делать не нужно.</p></section> }

function NewFlowModal({ date, accounts, counterparties, categories, onClose, onSubmit }: { date: string; accounts: Account[]; counterparties: DirectoryItem[]; categories: DirectoryItem[]; onClose: () => void; onSubmit: (draft: FlowDraft) => Promise<boolean> }) {
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [type, setType] = useState<'payment' | 'income'>('payment')
  const [amountError, setAmountError] = useState('')
  const typedCategories = categories.filter((category) => !category.type || category.type === type)
  const [draft, setDraft] = useState({ date, accountId: accounts[0]?.id ?? '', counterpartyId: counterparties[0]?.id ?? '', categoryId: typedCategories[0]?.id ?? '', amount: '0', purpose: '', priority: 'normal' as FlowDraft['priority'] })
  useEffect(() => { setDraft((state) => {
    const available = categories.filter((category) => !category.type || category.type === type)
    return available.some((category) => category.id === state.categoryId)
      ? state : { ...state, categoryId: '' }
  }) }, [categories, type])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting) return
    setSubmitError('')
    let amountKopecks: number
    try { amountKopecks = parseMoney(draft.amount, 1) } catch (error) { setAmountError(error instanceof Error ? error.message : 'Некорректная сумма'); return }
    if (!draft.accountId || !draft.counterpartyId || !draft.categoryId) { setSubmitError('Выберите счёт, контрагента и подходящую статью.'); return }
    const { amount: _amount, ...fields } = draft
    setSubmitting(true)
    const created = await onSubmit({ ...fields, type, amountKopecks, status: type === 'payment' ? 'draft' : undefined })
    setSubmitting(false)
    if (created) onClose()
    else setSubmitError('Не удалось создать движение. Проверьте данные и повторите попытку.')
  }
  return <div className="modalBackdrop" onClick={onClose}><form className="modal formGrid" role="dialog" aria-modal="true" aria-labelledby="new-flow-title" onSubmit={submit} onClick={(e) => e.stopPropagation()}><header><h2 id="new-flow-title">Новое движение</h2><button className="iconButton" type="button" aria-label="Закрыть" onClick={onClose}><i className="fa-solid fa-xmark" /></button></header><fieldset className="formGrid" disabled={submitting} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><label>Тип<select value={type} onChange={(e) => setType(e.target.value as 'payment' | 'income')}><option value="payment">Заявка на платёж</option><option value="income">Поступление</option></select></label><label>Дата<input type="date" value={draft.date} onChange={(e) => setDraft((s) => ({ ...s, date: e.target.value }))} /></label><label>Счёт<select value={draft.accountId} onChange={(e) => setDraft((s) => ({ ...s, accountId: e.target.value }))}>{accounts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Контрагент<select value={draft.counterpartyId} onChange={(e) => setDraft((s) => ({ ...s, counterpartyId: e.target.value }))}>{counterparties.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Статья<select value={draft.categoryId} onChange={(e) => setDraft((s) => ({ ...s, categoryId: e.target.value }))}><option value="">Выберите статью</option>{typedCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label>Сумма<input type="text" inputMode="decimal" value={draft.amount} onChange={(e) => { setDraft((s) => ({ ...s, amount: e.target.value })); setAmountError('') }} aria-invalid={!!amountError} /></label>{amountError && <div className="formError" role="alert">{amountError}</div>}{submitError && <div className="formError" role="alert">{submitError}</div>}{type === 'payment' && <label>Приоритет<select value={draft.priority} onChange={(e) => setDraft((s) => ({ ...s, priority: e.target.value as FlowDraft['priority'] }))}><option value="low">Низкий</option><option value="normal">Обычный</option><option value="high">Высокий</option></select></label>}<label>Назначение<input value={draft.purpose} onChange={(e) => setDraft((s) => ({ ...s, purpose: e.target.value }))} /></label><button className="button primary wide" disabled={submitting}>{submitting ? 'Создание…' : 'Создать'}</button></fieldset></form></div>
}
export default App
