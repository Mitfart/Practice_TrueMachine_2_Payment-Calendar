<?php

namespace App\Http\Controllers;

use App\Actions\BalanceForecast;
use App\Models\Account;
use Carbon\Carbon;
use Illuminate\Http\Request;

class CalendarController extends Controller
{
    public function index(Request $request, BalanceForecast $forecast)
    {
        abort_if($request->user()->company_id === null, 403, 'Компания пользователя не задана');
        $companyId = (int) $request->user()->company_id;
        $validated = $request->validate([
            'from' => 'required|date',
            'to' => 'required|date|after_or_equal:from',
            'account_id' => 'nullable|exists:accounts,id',
            'item_id' => 'nullable|exists:items,id',
            'counterparty_id' => 'nullable|exists:counterparties,id',
            'status' => 'nullable|in:draft,on_approval,approved,in_registry,paid,rejected',
        ]);
        $from = Carbon::parse($validated['from'])->startOfDay();
        $to = Carbon::parse($validated['to'])->startOfDay();
        $accounts = Account::where('company_id', $companyId)
            ->when($request->filled('account_id'), fn ($query) => $query->where('id', $validated['account_id']))
            ->get();
        $result = [];
        foreach ($accounts as $account) {
            $result[$account->id] = [
                'account_name' => $account->name,
                'days' => $forecast->days($account, $companyId, $from, $to, $validated),
            ];
        }

        return response()->json($result);
    }
}
