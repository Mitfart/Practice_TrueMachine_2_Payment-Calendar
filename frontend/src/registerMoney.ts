export function sumKopecks(amounts: readonly number[]): number {
  return amounts.reduce((sum, amount) => {
    if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(sum + amount)) {
      throw new Error('Некорректная или слишком большая сумма реестра')
    }
    return sum + amount
  }, 0)
}

export function formatSignedKopecks(amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new Error('Некорректная сумма в копейках')
  const value = Math.abs(amount)
  const rubles = Math.floor(value / 100)
  const fraction = String(value % 100).padStart(2, '0')
  return `${amount < 0 ? '-' : ''}${new Intl.NumberFormat('ru-RU').format(rubles)},${fraction} ₽`
}

export function formatKopecks(amount: number): string {
  return formatSignedKopecks(sumKopecks([amount]))
}
