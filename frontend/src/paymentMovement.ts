import type { FlowType, PaymentStatus, UserRole } from './apiFacade'

export function canMovePayment(role: UserRole | undefined, type: FlowType, status: PaymentStatus | undefined): boolean {
  return (role === 'initiator' || role === 'treasurer' || role === 'admin')
    && type === 'payment' && (status === 'draft' || status === 'approved')
}
