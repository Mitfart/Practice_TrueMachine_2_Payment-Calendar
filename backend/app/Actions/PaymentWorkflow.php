<?php

namespace App\Actions;

use App\Models\Account;
use App\Models\Approval;
use App\Models\Payment;
use Illuminate\Support\Facades\DB;

class PaymentWorkflow
{
    public function submit(Payment $payment, int $companyId, ?int $userId): Payment
    {
        return DB::transaction(function () use ($payment, $companyId, $userId) {
            $current = Payment::whereKey($payment->id)->where('company_id', $companyId)->lockForUpdate()->firstOrFail();
            abort_unless($current->status === 'draft', 422, 'Отправить на согласование можно только черновик');
            $before = PaymentHistory::snapshot($current);
            $current->update(['status' => 'on_approval']);
            PaymentHistory::record($current, $userId, 'submitted', $before, PaymentHistory::snapshot($current));
            return $current->load($this->relations($companyId));
        });
    }

    public function decide(Payment $payment, int $companyId, $userId, array $validated): Payment
    {
        $relations = $this->relations($companyId);

        for ($attempt = 0; $attempt < 5; $attempt++) {
            $accountId = (int) Payment::where('company_id', $companyId)->findOrFail($payment->id)->account_id;
            $result = DB::transaction(function () use ($payment, $companyId, $userId, $validated, $accountId, $relations) {
                Account::where('company_id', $companyId)->whereKey($accountId)->lockForUpdate()->firstOrFail();
                $current = Payment::where('company_id', $companyId)->whereKey($payment->id)->lockForUpdate()->firstOrFail();
                if ((int) $current->account_id !== $accountId) {
                    return null;
                }
                abort_unless($current->status === 'on_approval', 422, 'Заявка не находится на согласовании');
                $before = PaymentHistory::snapshot($current);
                $current->update(['status' => $validated['decision']]);

                Approval::create([
                    'payment_id' => $current->id,
                    'user_id'    => $userId,
                    'decision'   => $validated['decision'],
                    'comment'    => $validated['comment'] ?? null,
                ]);

                PaymentHistory::record($current, $userId, 'decided', $before, PaymentHistory::snapshot($current), $validated['comment'] ?? null);
                return $current->load($relations);
            });
            if ($result !== null) {
                return $result;
            }
        }
        abort(409, 'Счёт заявки изменился параллельно; повторите запрос');
    }

    public function moveApproved(Payment $payment, int $companyId, string $date, ?int $userId): Payment
    {
        for ($attempt = 0; $attempt < 5; $attempt++) {
            $accountId = (int) Payment::where('company_id', $companyId)->findOrFail($payment->id)->account_id;
            $result = DB::transaction(function () use ($payment, $companyId, $date, $accountId, $userId) {
                // Match registry creation's account-before-payment lock order.
                Account::where('company_id', $companyId)->whereKey($accountId)->lockForUpdate()->firstOrFail();
                $current = Payment::where('company_id', $companyId)->whereKey($payment->id)->lockForUpdate()->firstOrFail();
                if ((int) $current->account_id !== $accountId) {
                    return null;
                }
                abort_unless($current->status === 'approved', 422, 'Переносить можно только согласованную заявку');
                $before = PaymentHistory::snapshot($current);
                $current->fill(['payment_date' => \Carbon\Carbon::parse($date)->toDateString()]);
                if ($current->isDirty()) {
                    $current->save();
                    PaymentHistory::record($current, $userId, 'moved', $before, PaymentHistory::snapshot($current));
                }

                return $current->load($this->relations($companyId));
            });
            if ($result !== null) {
                return $result;
            }
        }
        abort(409, 'Счёт заявки изменился параллельно; повторите запрос');
    }

    private function relations(int $companyId): array
    {
        return [
            'account' => fn ($query) => $query->where('company_id', $companyId),
            'counterparty' => fn ($query) => $query->where('company_id', $companyId),
            'item' => fn ($query) => $query->where('company_id', $companyId),
            'approvals',
        ];
    }
}
