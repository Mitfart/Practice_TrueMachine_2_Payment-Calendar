<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\TestCase;

class CalendarOpeningBalanceRegressionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        // Never use the configured application database or run migrations.
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'database.connections.sqlite.url' => null]);
        DB::purge('sqlite');
        Schema::create('accounts', function (Blueprint $table) {
            $table->id(); $table->string('name'); $table->bigInteger('opening_balance_kopecks'); $table->integer('company_id');
        });
        Schema::create('items', function (Blueprint $table) { $table->id(); });
        Schema::create('counterparties', function (Blueprint $table) { $table->id(); });
        Schema::create('incomes', function (Blueprint $table) {
            $table->id(); $table->integer('company_id'); $table->integer('account_id'); $table->integer('item_id'); $table->integer('counterparty_id');
            $table->bigInteger('amount_kopecks'); $table->date('income_date');
        });
        Schema::create('payments', function (Blueprint $table) {
            $table->id(); $table->integer('company_id'); $table->integer('account_id'); $table->integer('item_id'); $table->integer('counterparty_id');
            $table->bigInteger('amount_kopecks'); $table->date('payment_date'); $table->string('status');
        });
        DB::table('accounts')->insert([
            ['id' => 1, 'name' => 'Own', 'opening_balance_kopecks' => 9007199254740993, 'company_id' => 1],
            ['id' => 2, 'name' => 'Other', 'opening_balance_kopecks' => 100, 'company_id' => 2],
        ]);
        DB::table('items')->insert([['id' => 1], ['id' => 2]]);
        DB::table('counterparties')->insert([['id' => 1], ['id' => 2]]);
        $this->actingAs(new User(['company_id' => 1, 'role' => 'initiator']), 'sanctum');
    }

    private function income(int $amount, string $date, int $item = 1, int $counterparty = 1, int $company = 1): void
    {
        DB::table('incomes')->insert(['company_id' => $company, 'account_id' => 1, 'item_id' => $item, 'counterparty_id' => $counterparty, 'amount_kopecks' => $amount, 'income_date' => $date]);
    }

    private function payment(int $amount, string $date, string $status, int $item = 1, int $counterparty = 1, int $company = 1): void
    {
        DB::table('payments')->insert(['company_id' => $company, 'account_id' => 1, 'item_id' => $item, 'counterparty_id' => $counterparty, 'amount_kopecks' => $amount, 'payment_date' => $date, 'status' => $status]);
    }

    public function test_prior_movements_and_boundary_days_preserve_integer_balances_and_tenant_scope(): void
    {
        $this->income(100, '2026-06-01');
        foreach (['approved', 'in_registry', 'paid', 'draft', 'on_approval', 'rejected'] as $status) {
            $this->payment(10, '2026-06-02', $status);
        }
        $this->income(20, '2026-06-03');
        $this->payment(5, '2026-06-03', 'approved');
        $this->payment(50, '2026-06-05', 'paid');

        $response = $this->getJson('/api/calendar?from=2026-06-03&to=2026-06-04')->assertOk();
        $response->assertJsonPath('1.days.2026-06-03.income', 20)
            ->assertJsonPath('1.days.2026-06-03.expense', 5)
            ->assertJsonPath('1.days.2026-06-03.balance', 9007199254741078)
            ->assertJsonPath('1.days.2026-06-04.balance', 9007199254741078)
            ->assertJsonMissingPath('2');
        $this->getJson('/api/calendar?from=2026-06-04&to=2026-06-04&account_id=1')
            ->assertOk()->assertJsonPath('1.days.2026-06-04.balance', 9007199254741078);
        $this->getJson('/api/calendar?from=2026-06-03&to=2026-06-03&account_id=2')
            ->assertOk()->assertExactJson([]);
    }

    public function test_filters_apply_identically_to_history_and_period_and_status_does_not_filter_income(): void
    {
        $this->income(100, '2026-06-01');
        $this->income(900, '2026-06-01', 2);
        $this->income(800, '2026-06-01', 1, 2);
        $this->payment(40, '2026-06-01', 'draft');
        $this->payment(200, '2026-06-01', 'approved');
        $this->payment(300, '2026-06-01', 'draft', 2);
        $this->income(20, '2026-06-03');
        $this->payment(50, '2026-06-03', 'draft');
        $this->payment(70, '2026-06-03', 'approved');

        $this->getJson('/api/calendar?from=2026-06-03&to=2026-06-03&item_id=1&counterparty_id=1&status=draft')
            ->assertOk()->assertJsonPath('1.days.2026-06-03.income', 20)
            ->assertJsonPath('1.days.2026-06-03.expense', 50)
            ->assertJsonPath('1.days.2026-06-03.balance', 9007199254741023);
    }

    public function test_foreign_company_movements_on_own_account_are_excluded_from_history_and_period(): void
    {
        $this->income(100, '2026-06-01');
        $this->payment(40, '2026-06-01', 'draft');
        $this->income(20, '2026-06-03');
        $this->payment(50, '2026-06-03', 'draft');
        $this->income(1000, '2026-06-01', 1, 1, 2);
        $this->payment(2000, '2026-06-01', 'draft', 1, 1, 2);
        $this->income(3000, '2026-06-03', 1, 1, 2);
        $this->payment(4000, '2026-06-03', 'draft', 1, 1, 2);

        $this->getJson('/api/calendar?from=2026-06-03&to=2026-06-03&account_id=1&item_id=1&counterparty_id=1&status=draft')
            ->assertOk()->assertJsonPath('1.days.2026-06-03.income', 20)
            ->assertJsonPath('1.days.2026-06-03.expense', 50)
            ->assertJsonPath('1.days.2026-06-03.balance', 9007199254741023);
    }

    public function test_user_without_company_is_forbidden(): void
    {
        $this->actingAs(new User(['company_id' => null, 'role' => 'initiator']), 'sanctum');

        $this->getJson('/api/calendar?from=2026-06-03&to=2026-06-03')->assertForbidden();
    }

    public function test_prior_movements_can_create_a_gap_before_the_first_day(): void
    {
        DB::table('accounts')->where('id', 1)->update(['opening_balance_kopecks' => 10]);
        $this->payment(15, '2026-06-01', 'paid');
        $this->getJson('/api/calendar?from=2026-06-03&to=2026-06-03')
            ->assertOk()->assertJsonPath('1.days.2026-06-03.balance', -5)
            ->assertJsonPath('1.days.2026-06-03.is_gap', true);
    }
}
