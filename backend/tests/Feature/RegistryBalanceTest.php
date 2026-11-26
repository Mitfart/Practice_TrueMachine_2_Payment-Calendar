<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class RegistryBalanceTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'database.connections.sqlite.url' => null]);
        DB::purge('sqlite');
        Schema::create('accounts', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->string('name');
            $table->bigInteger('opening_balance_kopecks');
        });
        Schema::create('incomes', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->unsignedBigInteger('account_id');
            $table->bigInteger('amount_kopecks'); $table->date('income_date');
        });
        Schema::create('payments', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->unsignedBigInteger('account_id');
            $table->bigInteger('amount_kopecks'); $table->date('payment_date'); $table->string('status'); $table->timestamps();
        });
        Schema::create('registries', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id'); $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('created_by'); $table->date('registry_date'); $table->string('status'); $table->timestamps();
        });
        Schema::create('registry_payment', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('registry_id'); $table->unsignedBigInteger('payment_id'); $table->timestamps();
        });
        (require database_path('migrations/2026_11_26_000000_create_payment_history_table.php'))->up();
        DB::table('accounts')->insert([
            ['id' => 1, 'company_id' => 1, 'name' => 'Счёт', 'opening_balance_kopecks' => 10000],
            ['id' => 2, 'company_id' => 1, 'name' => 'Другой', 'opening_balance_kopecks' => 0],
        ]);
        $user = new User(['name' => 'Test', 'role' => 'admin', 'company_id' => 1]);
        $user->id = 1;
        Sanctum::actingAs($user);
    }

    private function income(int $amount, string $date, int $company = 1, int $account = 1): void
    {
        DB::table('incomes')->insert(['company_id' => $company, 'account_id' => $account, 'amount_kopecks' => $amount, 'income_date' => $date]);
    }

    private function payment(int $id, int $amount, string $date, string $status, int $company = 1, int $account = 1): void
    {
        DB::table('payments')->insert(['id' => $id, 'company_id' => $company, 'account_id' => $account,
            'amount_kopecks' => $amount, 'payment_date' => $date, 'status' => $status]);
    }

    private function createRegistry()
    {
        return $this->postJson('/api/registries', ['account_id' => 1, 'registry_date' => '2026-06-10']);
    }

    public function test_full_end_of_day_balance_allows_zero_without_double_subtracting(): void
    {
        $this->income(500, '2026-06-09');
        $this->income(300, '2026-06-10');
        $this->payment(1, 1000, '2026-06-01', 'approved');
        $this->payment(2, 2000, '2026-06-02', 'in_registry');
        $this->payment(3, 3000, '2026-06-10', 'paid');
        $this->payment(4, 2000, '2026-06-10', 'approved');
        $this->payment(5, 2800, '2026-06-10', 'approved');
        // Outside the date, status, account or company must not affect the balance.
        $this->payment(6, 999999, '2026-06-11', 'approved');
        $this->payment(7, 999999, '2026-06-10', 'draft');
        $this->payment(8, 999999, '2026-06-10', 'on_approval');
        $this->payment(9, 999999, '2026-06-10', 'rejected');
        $this->payment(10, 999999, '2026-06-10', 'approved', 2);
        $this->payment(11, 999999, '2026-06-10', 'approved', 1, 2);

        $this->createRegistry()->assertCreated()->assertJsonCount(2, 'payments');
        $this->assertDatabaseCount('registry_payment', 2);
        $this->assertDatabaseHas('payments', ['id' => 4, 'status' => 'in_registry']);
        $this->assertDatabaseHas('payments', ['id' => 5, 'status' => 'in_registry']);
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'approved']);
    }

    public function test_shortage_by_one_kopeck_prevents_any_changes(): void
    {
        $this->income(1, '2026-06-09');
        $this->income(5000, '2026-06-11');
        $this->income(5000, '2026-06-10', 2);
        $this->income(5000, '2026-06-10', 1, 2);
        $this->payment(1, 5000, '2026-06-10', 'approved');
        $this->payment(2, 5002, '2026-06-10', 'approved');

        $this->createRegistry()->assertUnprocessable()->assertJsonPath('message', 'Недостаточно средств на счёте для всех согласованных заявок на эту дату');
        $this->assertDatabaseCount('registries', 0);
        $this->assertDatabaseCount('registry_payment', 0);
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'approved']);
        $this->assertDatabaseHas('payments', ['id' => 2, 'status' => 'approved']);
    }

    public function test_no_approved_payments_does_not_create_registry(): void
    {
        $this->payment(1, 100, '2026-06-10', 'draft');
        $this->createRegistry()->assertUnprocessable()->assertJsonPath('message', 'Нет согласованных заявок на эту дату');
        $this->assertDatabaseCount('registries', 0);
        $this->assertDatabaseCount('registry_payment', 0);
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'draft']);
    }
}
