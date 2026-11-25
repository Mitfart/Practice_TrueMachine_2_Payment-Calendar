<?php

namespace App\Actions;

use App\Models\Account;
use App\Models\Income;
use App\Models\Payment;
use Carbon\Carbon;
use Carbon\CarbonPeriod;
use Illuminate\Database\Eloquent\Builder;

/** Computes account balances in integer kopecks, scoped to one company. */
class BalanceForecast
{
    private const EXPENSE_STATUSES = ['approved', 'in_registry', 'paid'];

    /** @param array{item_id?: int|string|null, counterparty_id?: int|string|null, status?: string|null} $filters */
    public function days(Account $account, int $companyId, Carbon $from, Carbon $to, array $filters = []): array
    {
        [$incomeQuery, $expenseQuery] = $this->movements($account, $companyId, $filters);
        $start = $from->toDateString();
        $end = $to->toDateString();
        $incomes = (clone $incomeQuery)->whereBetween('income_date', [$start, $end])
            ->selectRaw('income_date, sum(amount_kopecks) as total')->groupBy('income_date')->pluck('total', 'income_date');
        $expenses = (clone $expenseQuery)->whereBetween('payment_date', [$start, $end])
            ->selectRaw('payment_date, sum(amount_kopecks) as total')->groupBy('payment_date')->pluck('total', 'payment_date');
        $balance = (int) $account->opening_balance_kopecks
            + (int) (clone $incomeQuery)->where('income_date', '<', $start)->sum('amount_kopecks')
            - (int) (clone $expenseQuery)->where('payment_date', '<', $start)->sum('amount_kopecks');
        $days = [];
        foreach (CarbonPeriod::create($from, $to) as $day) {
            $date = $day->toDateString();
            $income = (int) ($incomes[$date] ?? 0);
            $expense = (int) ($expenses[$date] ?? 0);
            $balance += $income - $expense;
            $days[$date] = ['income' => $income, 'expense' => $expense, 'balance' => $balance, 'is_gap' => $balance < 0];
        }

        return $days;
    }

    /** Full, unfiltered end-of-day balance; callers own transaction and locks. */
    public function endOfDay(Account $account, int $companyId, string $date): int
    {
        [$incomes, $expenses] = $this->movements($account, $companyId, []);

        return (int) $account->opening_balance_kopecks
            + (int) $incomes->where('income_date', '<=', $date)->sum('amount_kopecks')
            - (int) $expenses->where('payment_date', '<=', $date)->sum('amount_kopecks');
    }

    /** @return array{Builder, Builder} */
    private function movements(Account $account, int $companyId, array $filters): array
    {
        $incomes = Income::where('account_id', $account->id)->where('company_id', $companyId);
        $expenses = Payment::where('account_id', $account->id)->where('company_id', $companyId);
        foreach (['item_id', 'counterparty_id'] as $field) {
            if (isset($filters[$field]) && $filters[$field] !== '') {
                $incomes->where($field, $filters[$field]);
                $expenses->where($field, $filters[$field]);
            }
        }
        if (isset($filters['status']) && $filters['status'] !== '') {
            $expenses->where('status', $filters['status']);
        } else {
            $expenses->whereIn('status', self::EXPENSE_STATUSES);
        }

        return [$incomes, $expenses];
    }
}
