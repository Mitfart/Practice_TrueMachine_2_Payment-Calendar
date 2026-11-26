<?php

namespace App\Http\Controllers;

use App\Actions\PaymentWorkflow;
use App\Actions\PaymentHistory;
use App\Models\Payment;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class PaymentController extends Controller
{
    public function index(Request $request)
    {
        $companyId = $this->companyId($request);

        return Payment::with($this->relations($companyId))
            ->where('company_id', $companyId)
            ->get();
    }

    public function store(Request $request)
    {
        $companyId = $this->companyId($request);
        $validated = $request->validate([
            'account_id'      => ['required', Rule::exists('accounts', 'id')->where('company_id', $companyId)],
            'counterparty_id' => ['required', Rule::exists('counterparties', 'id')->where('company_id', $companyId)],
            'item_id'         => ['required', Rule::exists('items', 'id')->where('company_id', $companyId)->where('type', 'expense')],
            'amount_kopecks'  => 'required|integer|min:1',
            'payment_date'    => 'required|date',
            'purpose'         => 'nullable|string|max:255',
            'priority'        => 'sometimes|in:low,normal,high',
            'status'          => 'sometimes|in:draft',
        ]);

        $validated['status'] = 'draft';
        $validated['company_id'] = $companyId;
        return DB::transaction(function () use ($validated, $request, $companyId) {
            $payment = Payment::create($validated)->refresh();
            PaymentHistory::record($payment, $request->user()->id, 'created', null, PaymentHistory::snapshot($payment));
            return $payment->load($this->relations($companyId));
        });
    }

    public function history(Request $request, string $paymentId)
    {
        $companyId = $this->companyId($request);
        abort_unless(ctype_digit($paymentId), 404);
        $paymentId = ltrim($paymentId, '0');
        abort_if($paymentId === '' || strlen($paymentId) > 19 || (strlen($paymentId) === 19 && strcmp($paymentId, '9223372036854775807') > 0), 404);
        // Fail closed if a deleted identifier was reused by a different tenant.
        $live = Payment::whereKey($paymentId)->first();
        abort_if($live && ($live->company_id === null || (int) $live->company_id !== $companyId), 404);
        $history = DB::table('payment_history')->where('company_id', $companyId)->where('payment_id', $paymentId)->orderBy('id')->get();
        abort_if($history->isEmpty() && ! Payment::where('company_id', $companyId)->whereKey($paymentId)->exists(), 404);
        return $history->map(function ($row) {
            foreach (['before', 'after'] as $field) {
                $snapshot = $row->$field === null ? null : json_decode($row->$field, true, 512, JSON_BIGINT_AS_STRING | JSON_THROW_ON_ERROR);
                if (is_array($snapshot) && array_key_exists('amount_kopecks', $snapshot) && $snapshot['amount_kopecks'] !== null) {
                    $snapshot['amount_kopecks'] = (string) $snapshot['amount_kopecks'];
                }
                $row->$field = $snapshot;
            }
            return $row;
        });
    }

    public function show(Request $request, Payment $payment)
    {
        $this->assertCompany($request, $payment);
        return $payment->load($this->relations($this->companyId($request)));
    }

    public function update(Request $request, Payment $payment, PaymentWorkflow $workflow)
    {
        $companyId = $this->assertCompany($request, $payment);
        $validated = $request->validate([
            'account_id'      => ['sometimes', Rule::exists('accounts', 'id')->where('company_id', $companyId)],
            'counterparty_id' => ['sometimes', Rule::exists('counterparties', 'id')->where('company_id', $companyId)],
            'item_id'         => ['sometimes', Rule::exists('items', 'id')->where('company_id', $companyId)->where('type', 'expense')],
            'amount_kopecks'  => 'sometimes|integer|min:1',
            'payment_date'    => 'sometimes|date',
            'purpose'         => 'nullable|string|max:255',
            'priority'        => 'sometimes|in:low,normal,high',
            'status'          => 'sometimes|in:draft',
        ]);

        // A date-only move preserves approval; all other edits still require a draft.
        if ($payment->status === 'approved' && array_keys($request->all()) === ['payment_date']) {
            return $workflow->moveApproved($payment, $companyId, $validated['payment_date'], $request->user()->id);
        }

        // An echoed draft status is accepted for compatibility but is never written by CRUD.
        unset($validated['status']);
        return DB::transaction(function () use ($payment, $companyId, $validated, $request) {
            $current = Payment::whereKey($payment->id)->where('company_id', $companyId)->lockForUpdate()->firstOrFail();
            abort_unless($current->status === 'draft', 422, 'Изменять можно только черновик');
            $before = PaymentHistory::snapshot($current);
            $current->fill($validated);
            if ($current->isDirty()) {
                $current->save();
                PaymentHistory::record($current, $request->user()->id, 'updated', $before, PaymentHistory::snapshot($current));
            }
            return $current->load($this->relations($companyId));
        });
    }

    public function destroy(Request $request, Payment $payment)
    {
        $companyId = $this->assertCompany($request, $payment);
        return DB::transaction(function () use ($payment, $companyId, $request) {
            $current = Payment::whereKey($payment->id)->where('company_id', $companyId)->lockForUpdate()->firstOrFail();
            abort_unless($current->status === 'draft', 422, 'Удалять можно только черновик');
            PaymentHistory::record($current, $request->user()->id, 'deleted', PaymentHistory::snapshot($current), null);
            $current->delete();
            return response()->noContent();
        });
    }

    /**
     * Инициатор отправляет черновик на согласование.
     */
    public function submitForApproval(Request $request, Payment $payment, PaymentWorkflow $workflow)
    {
        $companyId = $this->assertCompany($request, $payment);

        return $workflow->submit($payment, $companyId, $request->user()->id);
    }

    /**
     * Руководитель выносит решение (согласовано / отклонено).
     */
    public function decide(Request $request, Payment $payment, PaymentWorkflow $workflow)
    {
        $companyId = $this->assertCompany($request, $payment);
        $validated = $request->validate([
            'decision' => 'required|in:approved,rejected',
            'comment'  => 'nullable|string|max:1000',
        ]);

        return $workflow->decide($payment, $companyId, $request->user()->id, $validated);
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

    private function companyId(Request $request): int
    {
        $companyId = $request->user()->company_id;
        abort_if($companyId === null, 403, 'Компания пользователя не задана');

        return (int) $companyId;
    }

    private function assertCompany(Request $request, Payment $payment): int
    {
        $companyId = $this->companyId($request);
        abort_unless($payment->company_id !== null && (int) $payment->company_id === $companyId, 404);

        return $companyId;
    }
}
