<?php

namespace App\Http\Controllers;

use App\Actions\BalanceForecast;
use App\Actions\RegistryWorkflow;
use App\Models\Registry;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class RegistryController extends Controller
{
    private function companyId(Request $request): int
    {
        abort_if($request->user()->company_id === null, 403);

        return (int) $request->user()->company_id;
    }

    private function scopedPayments(int $companyId): array
    {
        return ['payments' => fn ($query) => $query->where('payments.company_id', $companyId)];
    }

    public function index(Request $request)
    {
        $companyId = $this->companyId($request);

        return Registry::with($this->scopedPayments($companyId))->where('company_id', $companyId)->get();
    }

    public function store(Request $request, BalanceForecast $forecast, RegistryWorkflow $workflow)
    {
        $companyId = $this->companyId($request);
        $validated = $request->validate([
            'account_id' => ['required', Rule::exists('accounts', 'id')->where('company_id', $companyId)],
            'registry_date' => ['required', 'date'],
        ]);

        return $workflow->create($companyId, $request->user()->id, $validated, $forecast);
    }

    public function show(Request $request, Registry $registry)
    {
        $companyId = $this->companyId($request);
        abort_unless((int) $registry->company_id === $companyId && $registry->company_id !== null, 404);

        return $registry->load($this->scopedPayments($companyId));
    }

    public function export(Request $request, Registry $registry)
    {
        $companyId = $this->companyId($request);
        abort_unless((int) $registry->company_id === $companyId && $registry->company_id !== null, 404);
        $registry->load([
            'payments' => fn ($query) => $query->where('payments.company_id', $companyId),
            'payments.account' => fn ($query) => $query->where('company_id', $companyId),
            'payments.counterparty' => fn ($query) => $query->where('company_id', $companyId),
            'payments.item' => fn ($query) => $query->where('company_id', $companyId),
        ]);

        $stream = fopen('php://temp', 'r+');
        fputcsv($stream, ['Дата реестра', 'Счёт', 'Контрагент', 'Статья', 'Назначение', 'Сумма'], ',', '"', '');
        foreach ($registry->payments as $payment) {
            $amount = (int) $payment->amount_kopecks;
            $safeCell = static function ($value): string {
                $value = (string) $value;
                return preg_match('/^[\s\x00-\x1F]*[=+@-]/u', $value) ? "'" . $value : $value;
            };
            fputcsv($stream, [
                $safeCell($registry->registry_date),
                $safeCell($payment->account?->name ?? ''),
                $safeCell($payment->counterparty?->name ?? ''),
                $safeCell($payment->item?->name ?? ''),
                $safeCell($payment->purpose ?? ''),
                intdiv($amount, 100) . '.' . str_pad((string) ($amount % 100), 2, '0', STR_PAD_LEFT),
            ], ',', '"', '');
        }
        rewind($stream);
        $csv = stream_get_contents($stream);
        fclose($stream);

        $filename = 'registry_' . $registry->id . '_' . $registry->registry_date . '.csv';

        return response("\xEF\xBB\xBF" . $csv, 200, [
            'Content-Type' => 'text/csv; charset=UTF-8',
            'Content-Disposition' => "attachment; filename=\"$filename\"",
        ]);
    }

    // Demo only: persist status changes, without executing a bank payment.
    public function markPaid(Request $request, Registry $registry, RegistryWorkflow $workflow)
    {
        $companyId = $this->companyId($request);

        return $workflow->markPaid($registry, $companyId, $request->user()->id);
    }
}
