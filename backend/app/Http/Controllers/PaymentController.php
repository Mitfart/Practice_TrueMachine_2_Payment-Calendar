<?php

namespace App\Http\Controllers;

use App\Actions\PaymentWorkflow;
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
            'item_id'         => ['required', Rule::exists('items', 'id')->where('company_id', $companyId)],
            'amount_kopecks'  => 'required|integer|min:1',
            'payment_date'    => 'required|date',
            'purpose'         => 'nullable|string|max:255',
            'priority'        => 'sometimes|in:low,normal,high',
            'status'          => 'sometimes|in:draft',
        ]);

        $validated['status'] = 'draft';
        $validated['company_id'] = $companyId;
        $payment = Payment::create($validated);
        
        return $payment->load($this->relations($this->companyId($request)));
    }

    public function show(Request $request, Payment $payment)
    {
        $this->assertCompany($request, $payment);
        return $payment->load($this->relations($this->companyId($request)));
    }

    public function update(Request $request, Payment $payment)
    {
        $companyId = $this->assertCompany($request, $payment);
        $validated = $request->validate([
            'account_id'      => ['sometimes', Rule::exists('accounts', 'id')->where('company_id', $companyId)],
            'counterparty_id' => ['sometimes', Rule::exists('counterparties', 'id')->where('company_id', $companyId)],
            'item_id'         => ['sometimes', Rule::exists('items', 'id')->where('company_id', $companyId)],
            'amount_kopecks'  => 'sometimes|integer|min:1',
            'payment_date'    => 'sometimes|date',
            'purpose'         => 'nullable|string|max:255',
            'priority'        => 'sometimes|in:low,normal,high',
            'status'          => 'sometimes|in:draft',
        ]);

        // An echoed draft status is accepted for compatibility but is never written by CRUD.
        unset($validated['status']);
        return DB::transaction(function () use ($payment, $companyId, $validated) {
            $updated = Payment::whereKey($payment->id)
                ->where('company_id', $companyId)
                ->where('status', 'draft')
                ->update($validated);
            abort_unless($updated, 422, 'Изменять можно только черновик');

            return Payment::with($this->relations($companyId))
                ->where('company_id', $companyId)->findOrFail($payment->id);
        });
    }

    public function destroy(Request $request, Payment $payment)
    {
        $companyId = $this->assertCompany($request, $payment);
        $deleted = Payment::whereKey($payment->id)
            ->where('company_id', $companyId)
            ->where('status', 'draft')
            ->delete();
        abort_unless($deleted, 422, 'Удалять можно только черновик');
        return response()->noContent();
    }

    /**
     * Инициатор отправляет черновик на согласование.
     */
    public function submitForApproval(Request $request, Payment $payment, PaymentWorkflow $workflow)
    {
        $companyId = $this->assertCompany($request, $payment);

        return $workflow->submit($payment, $companyId);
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
