<?php

namespace App\Actions;

use App\Models\Payment;
use Illuminate\Support\Facades\DB;

class PaymentHistory
{
    private const FIELDS = ['account_id', 'counterparty_id', 'item_id', 'amount_kopecks', 'payment_date', 'purpose', 'priority', 'status'];

    public static function snapshot(Payment $payment): array
    {
        return collect($payment->getAttributes())->only(self::FIELDS)->all();
    }

    public static function record(Payment $payment, ?int $actorId, string $event, ?array $before, ?array $after, ?string $comment = null): void
    {
        DB::table('payment_history')->insert([
            'payment_id' => $payment->id,
            'company_id' => $payment->company_id,
            'actor_id' => $actorId,
            'event' => $event,
            'before' => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after' => $after === null ? null : json_encode($after, JSON_THROW_ON_ERROR),
            'comment' => $comment,
            'created_at' => now(),
        ]);
    }
}
