<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class RegistryTenantAtomicityTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        // The test owns its connection and never migrates a user's database.
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'database.connections.sqlite.url' => null]);
        DB::purge('sqlite');
        Schema::create('accounts', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id')->nullable(); $table->string('name'); $table->bigInteger('opening_balance_kopecks')->default(10000);
        });
        Schema::create('incomes', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id')->nullable(); $table->unsignedBigInteger('account_id');
            $table->bigInteger('amount_kopecks'); $table->date('income_date');
        });
        foreach (['counterparties', 'items'] as $name) {
            Schema::create($name, function (Blueprint $table) {
                $table->id(); $table->unsignedBigInteger('company_id')->nullable(); $table->string('name');
            });
        }
        Schema::create('payments', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id')->nullable(); $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('counterparty_id'); $table->unsignedBigInteger('item_id');
            $table->bigInteger('amount_kopecks'); $table->date('payment_date'); $table->string('purpose')->nullable();
            $table->string('status'); $table->timestamps();
        });
        Schema::create('registries', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('company_id')->nullable(); $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('created_by'); $table->date('registry_date'); $table->string('status'); $table->timestamps();
        });
        Schema::create('registry_payment', function (Blueprint $table) {
            $table->id(); $table->unsignedBigInteger('registry_id'); $table->unsignedBigInteger('payment_id'); $table->timestamps();
        });
        foreach (['accounts', 'counterparties', 'items'] as $name) {
            DB::table($name)->insert([['id' => 1, 'company_id' => 1, 'name' => 'Own'], ['id' => 2, 'company_id' => 2, 'name' => 'Secret']]);
        }
        (require database_path('migrations/2026_11_26_000000_create_payment_history_table.php'))->up();
        $this->asCompany(1);
    }

    private function asCompany(?int $companyId): void
    {
        $user = new User(['name' => 'Test', 'role' => 'admin', 'company_id' => $companyId]);
        $user->id = 1;
        Sanctum::actingAs($user);
    }

    private function payment(int $id, ?int $companyId, string $status = 'approved', int $account = 1): void
    {
        DB::table('payments')->insert(['id' => $id, 'company_id' => $companyId, 'account_id' => $account,
            'counterparty_id' => 1, 'item_id' => 1, 'amount_kopecks' => 100, 'payment_date' => '2026-06-01', 'status' => $status]);
    }

    private function registry(int $id, ?int $companyId): void
    {
        DB::table('registries')->insert(['id' => $id, 'company_id' => $companyId, 'account_id' => 1,
            'created_by' => 1, 'registry_date' => '2026-06-01', 'status' => 'draft']);
    }

    public function test_isolation_and_unassigned_user(): void
    {
        $this->registry(1, 1); $this->registry(2, 2); $this->registry(3, null);
        $this->payment(1, 2, 'in_registry');
        DB::table('registry_payment')->insert(['registry_id' => 1, 'payment_id' => 1]);
        $this->getJson('/api/registries')->assertOk()->assertJsonCount(1)->assertJsonCount(0, '0.payments');
        $this->getJson('/api/registries/1')->assertOk()->assertJsonCount(0, 'payments');
        $this->get('/api/registries/1/export')->assertOk()->assertDontSee('Secret');
        $this->getJson('/api/registries/2')->assertNotFound();
        $this->get('/api/registries/2/export')->assertNotFound();
        $this->postJson('/api/registries/2/mark-paid')->assertNotFound();
        $this->postJson('/api/registries', ['account_id' => 2, 'registry_date' => '2026-06-01'])->assertUnprocessable()->assertJsonValidationErrors('account_id');
        $this->asCompany(null);
        $this->getJson('/api/registries')->assertForbidden();
        $this->getJson('/api/registries/3')->assertForbidden();
        $this->get('/api/registries/3/export')->assertForbidden();
        $this->postJson('/api/registries/3/mark-paid')->assertForbidden();
        $this->postJson('/api/registries', ['account_id' => 1, 'registry_date' => '2026-06-01'])->assertForbidden();
    }

    public function test_create_and_demo_mark_paid_are_persistent_and_not_repeatable(): void
    {
        $this->payment(1, 1); $this->payment(2, 2); $this->payment(3, 1, 'draft');
        $payload = ['account_id' => 1, 'registry_date' => '2026-06-01'];
        $this->postJson('/api/registries', $payload)->assertCreated()->assertJsonCount(1, 'payments');
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'in_registry']);
        $this->postJson('/api/registries', $payload)->assertUnprocessable();
        $this->postJson('/api/registries/1/mark-paid')->assertOk()->assertJsonPath('status', 'paid');
        $this->postJson('/api/registries/1/mark-paid')->assertUnprocessable();
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'paid']);
        $this->assertDatabaseHas('payments', ['id' => 2, 'status' => 'approved']);
        $this->assertDatabaseHas('payments', ['id' => 3, 'status' => 'draft']);
        $this->assertDatabaseCount('registry_payment', 1);
    }

    public function test_registry_and_demo_paid_appear_in_payment_history(): void
    {
        $this->payment(1, 1);
        $this->postJson('/api/registries', ['account_id' => 1, 'registry_date' => '2026-06-01'])->assertCreated();
        $this->postJson('/api/registries/1/mark-paid')->assertOk();
        $this->getJson('/api/payments/1/history')->assertOk()->assertJsonCount(2)
            ->assertJsonPath('0.event', 'registered')->assertJsonPath('0.after.status', 'in_registry')
            ->assertJsonPath('1.event', 'paid')->assertJsonPath('1.after.status', 'paid');
    }

    public function test_audit_failure_rolls_back_registry_creation(): void
    {
        $this->payment(1, 1);
        DB::unprepared("CREATE TRIGGER fail_audit BEFORE INSERT ON payment_history BEGIN SELECT RAISE(ABORT, 'failure'); END");
        $this->postJson('/api/registries', ['account_id' => 1, 'registry_date' => '2026-06-01'])->assertStatus(500);
        $this->getJson('/api/payments/1/history')->assertOk()->assertJsonCount(0);
        $this->assertDatabaseCount('registries', 0);
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'approved']);
    }

    public function test_inconsistent_links_prevent_any_marking(): void
    {
        $this->registry(1, 1); $this->payment(1, 1, 'in_registry'); $this->payment(2, 2, 'in_registry');
        DB::table('registry_payment')->insert([['registry_id' => 1, 'payment_id' => 1], ['registry_id' => 1, 'payment_id' => 2]]);
        $this->postJson('/api/registries/1/mark-paid')->assertUnprocessable();
        $this->assertDatabaseHas('registries', ['id' => 1, 'status' => 'draft']);
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'in_registry']);
        $this->assertDatabaseHas('payments', ['id' => 2, 'status' => 'in_registry']);
    }

    public function test_database_failure_rolls_back_creation_and_marking(): void
    {
        $this->payment(1, 1); $this->payment(2, 1);
        DB::unprepared("CREATE TRIGGER fail_payment BEFORE UPDATE OF status ON payments WHEN NEW.id = 2 BEGIN SELECT RAISE(ABORT, 'failure'); END");
        $this->postJson('/api/registries', ['account_id' => 1, 'registry_date' => '2026-06-01'])->assertStatus(500);
        $this->assertDatabaseCount('registries', 0); $this->assertDatabaseCount('registry_payment', 0);
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'approved']);
        DB::unprepared('DROP TRIGGER fail_payment');
        $this->postJson('/api/registries', ['account_id' => 1, 'registry_date' => '2026-06-01'])->assertCreated();
        DB::unprepared("CREATE TRIGGER fail_payment BEFORE UPDATE OF status ON payments WHEN NEW.id = 2 BEGIN SELECT RAISE(ABORT, 'failure'); END");
        $this->postJson('/api/registries/1/mark-paid')->assertStatus(500);
        $this->assertDatabaseHas('registries', ['id' => 1, 'status' => 'draft']);
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'in_registry']);
    }
}
