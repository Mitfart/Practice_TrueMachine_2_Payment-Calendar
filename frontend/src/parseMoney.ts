// Parse a decimal ruble amount without floating-point arithmetic.
export function parseMoney(value: string, minimum: 0 | 1): number {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!match) throw new Error('Введите сумму цифрами, не более двух знаков после запятой.')

  const digits = (match[1] + (match[2] ?? '').padEnd(2, '0')).replace(/^0+/, '') || '0'
  const maximum = String(Number.MAX_SAFE_INTEGER)
  if (digits.length > maximum.length || (digits.length === maximum.length && digits > maximum)) {
    throw new Error('Сумма не должна превышать 90 071 992 547 409,91 ₽.')
  }
  const kopecks = Number(digits)
  if (kopecks < minimum) throw new Error('Сумма движения должна быть больше нуля.')
  return kopecks
}
