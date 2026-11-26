<?php

namespace App\Actions;

use App\Models\Account;
use App\Models\Payment;
use App\Models\Registry;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

class RegistryWorkflow
{
    public function create(int $companyId, $userId, array $validated, BalanceForecast $forecast)
    {
        return DB::transaction(function () use ($companyId, $userId, $validated, $forecast) {
            // Lock the account even when no payment qualifies.
            $account = Account::where('company_id', $companyId)->whereKey($validated['account_id'])->lockForUpdate()->firstOrFail();
            $date = Carbon::parse($validated['registry_date'])->toDateString();
            $payments = Payment::where('company_id', $companyId)
                ->where('account_id', $validated['account_id'])
                ->where('status', 'approved')
                ->whereDate('payment_date', $date)
                ->orderBy('id')->lockForUpdate()->get();

            if ($payments->isEmpty()) {
                return response()->json(['message' => 'Нет согласованных заявок на эту дату'], 422);
            }
            if ($forecast->endOfDay($account, $companyId, $date) < 0) {
                return response()->json(['message' => 'Недостаточно средств на счёте для всех согласованных заявок на эту дату'], 422);
            }

            $registry = Registry::create([
                'account_id' => $validated['account_id'],
                'created_by' => $userId,
                'registry_date' => $validated['registry_date'],
                'status' => 'draft',
                'company_id' => $companyId,
            ]);
            $registry->payments()->attach($payments->modelKeys());
            $payments->each(function ($payment) use ($userId, $registry) {
                $before = PaymentHistory::snapshot($payment);
                $payment->update(['status' => 'in_registry']);
                $after = PaymentHistory::snapshot($payment);
                $after['registry_id'] = $registry->id;
                PaymentHistory::record($payment, $userId, 'registered', $before, $after);
            });

            return $registry->load(['payments' => fn ($query) => $query->where('payments.company_id', $companyId)]);
        });
    }

    // Demo only: persist status changes, without executing a bank payment.
    public function markPaid(Registry $registry, int $companyId, ?int $userId)
    {
        return DB::transaction(function () use ($registry, $companyId, $userId) {
            $registry = Registry::whereKey($registry->id)->where('company_id', $companyId)->lockForUpdate()->firstOrFail();
            if ($registry->status === 'paid') {
                return response()->json(['message' => 'Реестр уже оплачен'], 422);
            }
            if (! Account::whereKey($registry->account_id)->where('company_id', $companyId)->lockForUpdate()->first()) {
                return response()->json(['message' => 'Счёт реестра недоступен'], 422);
            }

            // Inspect all links, not only tenant-filtered ones: inconsistent historical data
            // must not cause a partial update or modify another company's payment.
            $paymentIds = DB::table('registry_payment')->where('registry_id', $registry->id)->pluck('payment_id');
            $payments = Payment::whereIn('id', $paymentIds)->orderBy('id')->lockForUpdate()->get();
            if ($paymentIds->isEmpty() || $payments->count() !== $paymentIds->count()
                || $payments->contains(fn ($payment) => $payment->company_id === null
                    || (int) $payment->company_id !== $companyId
                    || (int) $payment->account_id !== (int) $registry->account_id
                    || $payment->status !== 'in_registry')) {
                return response()->json(['message' => 'Состав или статус платежей реестра некорректен'], 422);
            }

            $payments->each(function ($payment) use ($userId, $registry) {
                $before = PaymentHistory::snapshot($payment);
                $payment->update(['status' => 'paid']);
                $after = PaymentHistory::snapshot($payment);
                $after['registry_id'] = $registry->id;
                PaymentHistory::record($payment, $userId, 'paid', $before, $after);
            });
            $registry->update(['status' => 'paid']);

            return $registry->load(['payments' => fn ($query) => $query->where('payments.company_id', $companyId)]);
        });
    }
}
