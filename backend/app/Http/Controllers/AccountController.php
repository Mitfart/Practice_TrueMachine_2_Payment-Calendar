<?php

namespace App\Http\Controllers;

use App\Models\Account;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class AccountController extends Controller
{
    public function index(Request $request)
    {
        return Account::where('company_id', $this->companyId($request))->get();
    }

    public function store(Request $request)
    {
        $companyId = $this->companyId($request);
        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'currency' => 'required|string|size:3',
            'opening_balance_kopecks' => 'required|integer',
        ]);

        $validated['company_id'] = $companyId;
        return Account::create($validated);
    }

    public function show(Request $request, Account $account)
    {
        $this->assertCompany($request, $account);
        return $account;
    }

    public function update(Request $request, Account $account)
    {
        $companyId = $this->assertCompany($request, $account);
        $validated = $request->validate([
            'name' => 'sometimes|string|max:255',
            'currency' => 'sometimes|string|size:3',
            'opening_balance_kopecks' => 'sometimes|integer',
        ]);

        return DB::transaction(function () use ($account, $companyId, $validated) {
            $account = Account::where('company_id', $companyId)->whereKey($account->id)->lockForUpdate()->firstOrFail();
            $account->update($validated);
            return $account;
        });
    }

    public function destroy(Request $request, Account $account)
    {
        $this->assertCompany($request, $account);
        $account->delete();
        return response()->noContent();
    }

    private function companyId(Request $request): int
    {
        $companyId = $request->user()->company_id;
        abort_if($companyId === null, 403, 'Компания пользователя не задана');

        return (int) $companyId;
    }

    private function assertCompany(Request $request, Account $account): int
    {
        $companyId = $this->companyId($request);
        abort_unless($account->company_id !== null && (int) $account->company_id === $companyId, 404);

        return $companyId;
    }
}
