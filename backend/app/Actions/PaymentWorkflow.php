<?php

namespace App\Actions;

use App\Models\Account;
use App\Models\Approval;
use App\Models\Payment;
use Illuminate\Support\Facades\DB;

class PaymentWorkflow
{
    public function submit(Payment $payment, int $companyId): Payment
    {
        $relations = $this->relations($companyId);

        return DB::transaction(function () use ($payment, $companyId, $relations) {
            $updated = Payment::whereKey($payment->id)
                ->where('company_id', $companyId)
                ->where('status', 'draft')
                ->update(['status' => 'on_approval']);
            abort_unless($updated, 422, 'Отправить на согласование можно только черновик');

            return Payment::with($relations)
                ->where('company_id', $companyId)->findOrFail($payment->id);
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
                $current->update(['status' => $validated['decision']]);

                Approval::create([
                    'payment_id' => $current->id,
                    'user_id'    => $userId,
                    'decision'   => $validated['decision'],
                    'comment'    => $validated['comment'] ?? null,
                ]);

                return $current->load($relations);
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
