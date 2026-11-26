import { useEffect, useRef, useState, type FormEvent } from 'react'
import { paymentCalendarApi, type PaymentHistoryEntry } from './apiFacade'

const labels: Record<string, string> = {
  created: 'Создана', updated: 'Изменена', moved: 'Перенесена', deleted: 'Удалена',
  submitted: 'Отправлена на согласование', decided: 'Решение согласования',
  registered: 'Включена в реестр', paid: 'Демо: отмечена оплаченной',
}

export function PaymentHistory() {
  const [id, setId] = useState('')
  const [items, setItems] = useState<PaymentHistoryEntry[]>([])
  const [message, setMessage] = useState('')
  const revision = useRef(0)
  useEffect(() => () => { revision.current++ }, [])

  const search = async (event: FormEvent) => {
    event.preventDefault()
    const paymentId = id.trim()
    if (!/^\d+$/.test(paymentId) || /^0+$/.test(paymentId)) {
      setMessage('Укажите положительный номер заявки.')
      setItems([])
      return
    }
    const current = ++revision.current
    setMessage('Загрузка…')
    setItems([])
    try {
      const entries = await paymentCalendarApi.getPaymentHistory(paymentId)
      if (current !== revision.current) return
      setItems(entries)
      setMessage(entries.length ? '' : 'История для этой заявки пока не записывалась.')
    } catch {
      if (current === revision.current) setMessage('Не удалось загрузить историю: заявка недоступна или нет связи с сервером.')
    }
  }

  return <section className="panel" aria-label="История заявки">
    <h2>История заявки</h2>
    <p>Записи ведутся с момента включения журнала; для ранее существовавших и автоматически созданных демонстрационных данных история создания может отсутствовать. Поиск доступен и для удалённого черновика.</p>
    <form onSubmit={search}>
      <label>Номер заявки <input inputMode="numeric" value={id} onChange={(event) => { revision.current++; setId(event.target.value); setItems([]); setMessage('') }} /></label>{' '}
      <button className="button" type="submit">Показать историю</button>
    </form>
    {message && <p role="status">{message}</p>}
    {items.length > 0 && <ol>{items.map((entry) => <li key={entry.id}>
      <strong>{labels[entry.event] ?? entry.event}</strong> · {entry.created_at} · пользователь #{entry.actor_id ?? '—'}
      {entry.comment && <p>Комментарий: {entry.comment}</p>}
      {entry.before && <p>Было: {JSON.stringify(entry.before)}</p>}
      {entry.after && <p>Стало: {JSON.stringify(entry.after)}</p>}
    </li>)}</ol>}
  </section>
}
