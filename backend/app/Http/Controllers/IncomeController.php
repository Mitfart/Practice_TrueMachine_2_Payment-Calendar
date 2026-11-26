<?php

namespace App\Http\Controllers;

use App\Models\Account;
use App\Models\Income;
use Illuminate\Support\Facades\DB;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class IncomeController extends Controller
{
    public function index(Request $request)
    {
        $companyId = $this->companyId($request);
        return Income::with($this->relations($companyId))
            ->where('company_id', $companyId)
            ->get();
    }

    public function store(Request $request)
    {
        $companyId = $this->companyId($request);
        $validated = $request->validate([
            'account_id'      => ['required', Rule::exists('accounts', 'id')->where('company_id', $companyId)],
            'counterparty_id' => ['required', Rule::exists('counterparties', 'id')->where('company_id', $companyId)],
            'item_id'         => ['required', Rule::exists('items', 'id')->where('company_id', $companyId)->where('type', 'income')],
            'amount_kopecks'  => 'required|integer|min:1',
            'income_date'     => 'required|date',
        ]);

        return DB::transaction(function () use ($validated, $companyId) {
            Account::where('company_id', $companyId)->whereKey($validated['account_id'])->lockForUpdate()->firstOrFail();
            $validated['company_id'] = $companyId;
            return Income::create($validated)->load($this->relations($companyId));
        });
    }

    public function show(Request $request, Income $income)
    {
        $this->assertCompany($request, $income);
        return $income->load($this->relations($this->companyId($request)));
    }

    public function update(Request $request, Income $income)
    {
        $companyId = $this->assertCompany($request, $income);
        $validated = $request->validate([
            'account_id'      => ['sometimes', Rule::exists('accounts', 'id')->where('company_id', $companyId)],
            'counterparty_id' => ['sometimes', Rule::exists('counterparties', 'id')->where('company_id', $companyId)],
            'item_id'         => ['sometimes', Rule::exists('items', 'id')->where('company_id', $companyId)->where('type', 'income')],
            'amount_kopecks'  => 'sometimes|integer|min:1',
            'income_date'     => 'sometimes|date',
        ]);

        return $this->mutateIncome($income->id, $companyId, $validated, false);
    }

    public function destroy(Request $request, Income $income)
    {
        $companyId = $this->assertCompany($request, $income);
        $this->mutateIncome($income->id, $companyId, [], true);
        return response()->noContent();
    }

    private function mutateIncome(int $id, int $companyId, array $validated, bool $delete)
    {
        // A concurrent move can invalidate the first account read. Release all
        // locks and retry rather than acquiring an extra account out of order.
        for ($attempt = 0; $attempt < 5; $attempt++) {
            $oldAccountId = (int) Income::where('company_id', $companyId)->findOrFail($id)->account_id;
            $result = DB::transaction(function () use ($id, $companyId, $validated, $delete, $oldAccountId) {
                $ids = array_unique([$oldAccountId, (int) ($validated['account_id'] ?? $oldAccountId)]);
                sort($ids, SORT_NUMERIC);
                foreach ($ids as $accountId) {
                    Account::where('company_id', $companyId)->whereKey($accountId)->lockForUpdate()->firstOrFail();
                }
                $income = Income::where('company_id', $companyId)->whereKey($id)->lockForUpdate()->firstOrFail();
                if ((int) $income->account_id !== $oldAccountId) {
                    return null;
                }
                if ($delete) {
                    $income->delete();
                    return true;
                }
                $income->update($validated);
                return $income->load($this->relations($companyId));
            });
            if ($result !== null) {
                return $result;
            }
        }
        abort(409, 'Счёт поступления изменился параллельно; повторите запрос');
    }

    private function relations(int $companyId): array
    {
        return [
            'account' => fn ($query) => $query->where('company_id', $companyId),
            'counterparty' => fn ($query) => $query->where('company_id', $companyId),
            'item' => fn ($query) => $query->where('company_id', $companyId),
        ];
    }

    private function companyId(Request $request): int
    {
        $companyId = $request->user()->company_id;
        abort_if($companyId === null, 403, 'Компания пользователя не задана');

        return (int) $companyId;
    }

    private function assertCompany(Request $request, Income $income): int
    {
        $companyId = $this->companyId($request);
        abort_unless($income->company_id !== null && (int) $income->company_id === $companyId, 404);

        return $companyId;
    }
}
