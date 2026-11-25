<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class CalendarRegistryConsistencyTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'database.connections.sqlite.url' => null]);
        DB::purge('sqlite');
        Schema::create('accounts', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->string('name'); $table->bigInteger('opening_balance_kopecks');
        });
        Schema::create('items', fn (Blueprint $table) => $table->id());
        Schema::create('counterparties', fn (Blueprint $table) => $table->id());
        Schema::create('incomes', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('item_id'); $table->unsignedBigInteger('counterparty_id');
            $table->bigInteger('amount_kopecks'); $table->date('income_date');
        });
        Schema::create('payments', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('item_id'); $table->unsignedBigInteger('counterparty_id');
            $table->bigInteger('amount_kopecks'); $table->date('payment_date'); $table->string('status'); $table->timestamps();
        });
        Schema::create('registries', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('created_by'); $table->date('registry_date'); $table->string('status'); $table->timestamps();
        });
        Schema::create('registry_payment', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('registry_id'); $table->unsignedBigInteger('payment_id'); $table->timestamps();
        });
        DB::table('accounts')->insert(['id' => 1, 'company_id' => 1, 'name' => 'Счёт', 'opening_balance_kopecks' => 100]);
        DB::table('items')->insert([['id' => 1], ['id' => 2]]);
        DB::table('counterparties')->insert(['id' => 1]);
        $user = new User(['name' => 'Test', 'role' => 'admin', 'company_id' => 1]);
        $user->id = 1;
        Sanctum::actingAs($user);
    }

    public function test_registry_uses_full_balance_even_when_calendar_is_filtered(): void
    {
        DB::table('incomes')->insert(['company_id' => 1, 'account_id' => 1, 'item_id' => 2, 'counterparty_id' => 1, 'amount_kopecks' => 100, 'income_date' => '2026-06-09']);
        DB::table('payments')->insert(['id' => 1, 'company_id' => 1, 'account_id' => 1, 'item_id' => 1, 'counterparty_id' => 1, 'amount_kopecks' => 150, 'payment_date' => '2026-06-10', 'status' => 'approved']);

        $this->getJson('/api/calendar?from=2026-06-10&to=2026-06-10&account_id=1')
            ->assertOk()->assertJsonPath('1.days.2026-06-10.balance', 50);
        $this->getJson('/api/calendar?from=2026-06-10&to=2026-06-10&account_id=1&item_id=1')
            ->assertOk()->assertJsonPath('1.days.2026-06-10.balance', -50);
        $this->postJson('/api/registries', ['account_id' => 1, 'registry_date' => '2026-06-10'])
            ->assertCreated()->assertJsonCount(1, 'payments');
        $this->getJson('/api/calendar?from=2026-06-10&to=2026-06-10&account_id=1')
            ->assertOk()->assertJsonPath('1.days.2026-06-10.balance', 50);
    }
}
