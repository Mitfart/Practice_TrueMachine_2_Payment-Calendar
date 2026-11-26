<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class MovementCategoryTypeTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'database.connections.sqlite.url' => null]);
        DB::purge('sqlite');
        foreach (['accounts', 'counterparties'] as $name) {
            Schema::create($name, function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('company_id');
            });
            DB::table($name)->insert(['id' => 1, 'company_id' => 1]);
        }
        Schema::create('items', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('company_id')->nullable();
            $table->string('type');
            $table->string('name')->default('Статья');
            $table->timestamps();
        });
        DB::table('items')->insert([
            ['id' => 1, 'company_id' => 1, 'type' => 'expense'],
            ['id' => 2, 'company_id' => 1, 'type' => 'income'],
            ['id' => 3, 'company_id' => 2, 'type' => 'expense'],
            ['id' => 4, 'company_id' => 2, 'type' => 'income'],
        ]);
        Schema::create('payments', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('company_id');
            $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('counterparty_id');
            $table->unsignedBigInteger('item_id');
            $table->bigInteger('amount_kopecks');
            $table->date('payment_date');
            $table->string('purpose')->nullable();
            $table->string('priority')->default('normal');
            $table->string('status')->default('draft');
            $table->timestamps();
        });
        Schema::create('incomes', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('company_id');
            $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('counterparty_id');
            $table->unsignedBigInteger('item_id');
            $table->bigInteger('amount_kopecks');
            $table->date('income_date');
            $table->timestamps();
        });
        Schema::create('approvals', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('payment_id');
        });
        (require database_path('migrations/2026_11_26_000000_create_payment_history_table.php'))->up();
        Sanctum::actingAs(new User(['id' => 1, 'name' => 'Test', 'role' => 'admin', 'company_id' => 1]));
    }

    private function payload(string $dateField, int $itemId): array
    {
        return ['account_id' => 1, 'counterparty_id' => 1, 'item_id' => $itemId, 'amount_kopecks' => 100, $dateField => '2026-06-01'];
    }

    public function test_payment_rejects_income_category_on_creation(): void
    {
        $this->postJson('/api/payments', $this->payload('payment_date', 2))
            ->assertUnprocessable()->assertJsonValidationErrors('item_id');
    }

    public function test_payment_update_enforces_type_and_company(): void
    {
        $this->postJson('/api/payments', $this->payload('payment_date', 1))->assertCreated();
        foreach ([2, 3, 4, 999] as $itemId) {
            $this->patchJson('/api/payments/1', ['item_id' => $itemId])->assertUnprocessable()->assertJsonValidationErrors('item_id');
            $this->getJson('/api/payments/1')->assertOk()->assertJsonPath('item_id', 1);
        }
        $this->patchJson('/api/payments/1', ['item_id' => 1])->assertOk()->assertJsonPath('item_id', 1);
        $this->patchJson('/api/payments/1', ['purpose' => 'updated'])->assertOk()->assertJsonPath('item_id', 1);
    }

    public function test_income_creation_and_update_enforce_type_and_company(): void
    {
        foreach ([1, 3, 4, 999] as $itemId) {
            $this->postJson('/api/incomes', $this->payload('income_date', $itemId))->assertUnprocessable()->assertJsonValidationErrors('item_id');
        }
        $this->postJson('/api/incomes', $this->payload('income_date', 2))->assertCreated()->assertJsonPath('item_id', 2);
        foreach ([1, 3, 4, 999] as $itemId) {
            $this->patchJson('/api/incomes/1', ['item_id' => $itemId])->assertUnprocessable()->assertJsonValidationErrors('item_id');
            $this->getJson('/api/incomes/1')->assertOk()->assertJsonPath('item_id', 2);
        }
        $this->patchJson('/api/incomes/1', ['item_id' => 2])->assertOk()->assertJsonPath('item_id', 2);
        $this->patchJson('/api/incomes/1', ['amount_kopecks' => 200])->assertOk()->assertJsonPath('item_id', 2);
    }

    public function test_category_type_is_immutable_and_must_be_valid(): void
    {
        $this->patchJson('/api/items/1', ['type' => 'income'])->assertUnprocessable();
        $this->getJson('/api/items/1')->assertOk()->assertJsonPath('type', 'expense');
        $this->postJson('/api/items', ['name' => 'Invalid', 'type' => 'other'])->assertUnprocessable();
    }

    public function test_payment_creation_rejects_foreign_and_missing_categories(): void
    {
        foreach ([3, 4, 999] as $itemId) {
            $this->postJson('/api/payments', $this->payload('payment_date', $itemId))->assertUnprocessable()->assertJsonValidationErrors('item_id');
        }
    }
}
