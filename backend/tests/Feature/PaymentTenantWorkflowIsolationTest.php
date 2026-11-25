<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class PaymentTenantWorkflowIsolationTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        // Isolated in-memory schema: never migrate or alter the developer's database.
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'database.connections.sqlite.url' => null]);
        DB::purge('sqlite');
        foreach (['accounts', 'counterparties', 'items'] as $name) {
            Schema::create($name, function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('company_id')->nullable();
            });
            DB::table($name)->insert([['id' => 1, 'company_id' => 1], ['id' => 2, 'company_id' => 2]]);
        }
        Schema::create('payments', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('company_id')->nullable();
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
        Schema::create('approvals', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('payment_id');
            $table->unsignedBigInteger('user_id');
            $table->string('decision');
            $table->text('comment')->nullable();
            $table->timestamps();
        });
        Sanctum::actingAs(new User(['id' => 1, 'name' => 'Test', 'role' => 'admin', 'company_id' => 1]));
    }

    private function payload(): array
    {
        return ['account_id' => 1, 'counterparty_id' => 1, 'item_id' => 1, 'amount_kopecks' => 100, 'payment_date' => '2026-06-01'];
    }

    public function test_foreign_payment_is_inaccessible_through_all_payment_operations(): void
    {
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 2, 'company_id' => 2, 'status' => 'on_approval']));
        $this->getJson('/api/payments/2')->assertNotFound();
        $this->putJson('/api/payments/2', ['purpose' => 'changed'])->assertNotFound();
        $this->deleteJson('/api/payments/2')->assertNotFound();
        $this->postJson('/api/payments/2/submit')->assertNotFound();
        $this->postJson('/api/payments/2/decide', ['decision' => 'approved'])->assertNotFound();
        $this->getJson('/api/payments')->assertOk()->assertJsonCount(0);
        $this->assertDatabaseHas('payments', ['id' => 2, 'status' => 'on_approval']);
    }

    public function test_foreign_dictionary_ids_are_rejected_on_create_and_update(): void
    {
        foreach (['account_id', 'counterparty_id', 'item_id'] as $field) {
            $this->postJson('/api/payments', array_merge($this->payload(), [$field => 2]))->assertUnprocessable()->assertJsonValidationErrors($field);
        }
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 1, 'company_id' => 1, 'status' => 'draft']));
        foreach (['account_id', 'counterparty_id', 'item_id'] as $field) {
            $this->patchJson('/api/payments/1', [$field => 2])->assertUnprocessable()->assertJsonValidationErrors($field);
        }
        $this->assertDatabaseHas('payments', ['id' => 1, 'account_id' => 1, 'counterparty_id' => 1, 'item_id' => 1]);
    }

    public function test_crud_cannot_bypass_status_transitions(): void
    {
        foreach (['on_approval', 'approved', 'in_registry', 'paid', 'rejected'] as $status) {
            $this->postJson('/api/payments', array_merge($this->payload(), ['status' => $status]))->assertUnprocessable();
        }
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 1, 'company_id' => 1, 'status' => 'draft']));
        $this->patchJson('/api/payments/1', ['status' => 'approved'])->assertUnprocessable();
        $this->postJson('/api/payments/1/submit')->assertOk()->assertJsonPath('status', 'on_approval');
        $this->patchJson('/api/payments/1', ['status' => 'draft'])->assertUnprocessable();
        $this->deleteJson('/api/payments/1')->assertUnprocessable();
        $this->assertDatabaseHas('payments', ['id' => 1, 'status' => 'on_approval']);
    }

    public function test_historical_cross_company_relations_are_not_exposed(): void
    {
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 1, 'company_id' => 1, 'account_id' => 2, 'counterparty_id' => 2, 'item_id' => 2, 'status' => 'draft']));
        $this->getJson('/api/payments/1')->assertOk()->assertJsonPath('account', null)->assertJsonPath('counterparty', null)->assertJsonPath('item', null);
        $this->getJson('/api/payments')->assertOk()->assertJsonPath('0.account', null)->assertJsonPath('0.counterparty', null)->assertJsonPath('0.item', null);
    }

    public function test_draft_create_and_edit_remain_available(): void
    {
        $this->postJson('/api/payments', array_merge($this->payload(), ['status' => 'draft']))->assertSuccessful()->assertJsonPath('status', 'draft');
        $this->patchJson('/api/payments/1', ['purpose' => 'Updated', 'status' => 'draft'])->assertOk()->assertJsonPath('purpose', 'Updated');
    }

    public function test_user_without_company_cannot_access_unassigned_payments(): void
    {
        Sanctum::actingAs(new User(['name' => 'Unassigned', 'role' => 'admin', 'company_id' => null]));
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 3, 'company_id' => null, 'status' => 'draft']));
        $this->getJson('/api/payments')->assertForbidden();
        $this->getJson('/api/payments/3')->assertForbidden();
        $this->postJson('/api/payments', $this->payload())->assertForbidden();
    }
}
