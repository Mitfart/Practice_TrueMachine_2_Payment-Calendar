<?php

namespace App\Http\Controllers;

use App\Models\Counterparty;
use Illuminate\Http\Request;

class CounterpartyController extends Controller
{
    public function index(Request $request)
    {
        return Counterparty::where('company_id', $this->companyId($request))->get();
    }

    public function store(Request $request)
    {
        $companyId = $this->companyId($request);
        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'inn' => 'nullable|string|max:12',
            'kpp' => 'nullable|string|max:9',
            'bank_account' => 'nullable|string|max:20',
            'bank_bik' => 'nullable|string|max:9',
        ]);

        $validated['company_id'] = $companyId;
        return Counterparty::create($validated);
    }

    public function show(Request $request, Counterparty $counterparty)
    {
        $this->assertCompany($request, $counterparty);
        return $counterparty;
    }

    public function update(Request $request, Counterparty $counterparty)
    {
        $this->assertCompany($request, $counterparty);
        $validated = $request->validate([
            'name'         => 'sometimes|string|max:255',
            'inn'          => 'sometimes|string|max:12',
            'kpp'          => 'nullable|string|size:9',
            'bank_account' => 'sometimes|string|max:20',
            'bank_bik'     => 'sometimes|string|size:9',
        ]);

        $counterparty->update($validated);
        return $counterparty;
    }

    public function destroy(Request $request, Counterparty $counterparty)
    {
        $this->assertCompany($request, $counterparty);
        $counterparty->delete();
        return response()->noContent();
    }

    private function companyId(Request $request): int
    {
        $companyId = $request->user()->company_id;
        abort_if($companyId === null, 403, 'Компания пользователя не задана');

        return (int) $companyId;
    }

    private function assertCompany(Request $request, Counterparty $counterparty): int
    {
        $companyId = $this->companyId($request);
        abort_unless($counterparty->company_id !== null && (int) $counterparty->company_id === $companyId, 404);

        return $companyId;
    }
}
