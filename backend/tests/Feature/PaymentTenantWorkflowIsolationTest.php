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
        Schema::table('items', fn (Blueprint $table) => $table->string('type')->default('expense'));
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
        (require database_path('migrations/2026_11_26_000000_create_payment_history_table.php'))->up();
        $user = new User(['name' => 'Test', 'role' => 'admin', 'company_id' => 1]);
        $user->id = 1;
        Sanctum::actingAs($user);
    }

    public function test_payment_history_survives_deletion_and_is_tenant_scoped(): void
    {
        $this->postJson('/api/payments', $this->payload())->assertSuccessful();
        $this->deleteJson('/api/payments/1')->assertNoContent();
        $this->getJson('/api/payments/1/history')->assertOk()
            ->assertJsonCount(2)->assertJsonPath('0.event', 'created')->assertJsonPath('1.event', 'deleted');
        Sanctum::actingAs(new User(['name' => 'Other', 'role' => 'admin', 'company_id' => 2]));
        $this->getJson('/api/payments/1/history')->assertNotFound();
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 1, 'company_id' => 2, 'status' => 'draft']));
        Sanctum::actingAs(new User(['name' => 'First', 'role' => 'admin', 'company_id' => 1]));
        $this->getJson('/api/payments/1/history')->assertNotFound();
        Sanctum::actingAs(new User(['name' => 'Unassigned', 'role' => 'admin', 'company_id' => null]));
        $this->getJson('/api/payments/1/history')->assertForbidden();
    }

    public function test_history_records_changes_and_workflow_without_noop_events(): void
    {
        $this->postJson('/api/payments', $this->payload())->assertSuccessful();
        $this->patchJson('/api/payments/1', ['amount_kopecks' => 100])->assertOk();
        $this->patchJson('/api/payments/1', ['amount_kopecks' => 200])->assertOk();
        $this->postJson('/api/payments/1/submit')->assertOk();
        $this->postJson('/api/payments/1/decide', ['decision' => 'approved', 'comment' => 'OK'])->assertOk();
        $this->patchJson('/api/payments/1', ['payment_date' => '2026-06-02'])->assertOk();
        $this->getJson('/api/payments/1/history')->assertOk()->assertJsonCount(5)
            ->assertJsonPath('1.event', 'updated')->assertJsonPath('1.before.amount_kopecks', '100')
            ->assertJsonPath('1.after.amount_kopecks', '200')->assertJsonPath('2.event', 'submitted')
            ->assertJsonPath('3.event', 'decided')->assertJsonPath('3.comment', 'OK')
            ->assertJsonPath('4.event', 'moved')->assertJsonPath('4.after.payment_date', '2026-06-02');
    }

    public function test_history_preserves_purpose_changes(): void
    {
        $this->postJson('/api/payments', array_merge($this->payload(), ['purpose' => 'Original']))->assertSuccessful();
        $this->patchJson('/api/payments/1', ['purpose' => 'Revised'])->assertOk();
        $this->getJson('/api/payments/1/history')->assertOk()->assertJsonPath('1.before.purpose', 'Original')
            ->assertJsonPath('1.after.purpose', 'Revised');
    }

    public function test_history_preserves_large_kopeck_values_as_decimal_strings(): void
    {
        $this->postJson('/api/payments', array_merge($this->payload(), ['amount_kopecks' => 9007199254740993]))->assertSuccessful();
        $this->getJson('/api/payments/1/history')->assertOk()->assertJsonPath('0.after.amount_kopecks', '9007199254740993');
    }

    public function test_history_handles_legacy_and_invalid_identifiers(): void
    {
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 7, 'company_id' => 1, 'status' => 'draft']));
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 8, 'company_id' => null, 'status' => 'draft']));
        $this->getJson('/api/payments/7/history')->assertOk()->assertJsonCount(0);
        $this->getJson('/api/payments/8/history')->assertNotFound();
        $this->getJson('/api/payments/9999999999999999999999999999999/history')->assertNotFound();
        $this->getJson('/api/payments/nope/history')->assertNotFound();
    }

    public function test_audit_write_failure_rolls_back_the_payment_change(): void
    {
        $this->postJson('/api/payments', $this->payload())->assertSuccessful();
        DB::unprepared("CREATE TRIGGER fail_audit BEFORE INSERT ON payment_history BEGIN SELECT RAISE(ABORT, 'failure'); END");
        $this->patchJson('/api/payments/1', ['amount_kopecks' => 200])->assertStatus(500);
        $this->getJson('/api/payments/1')->assertOk()->assertJsonPath('amount_kopecks', 100);
        $this->getJson('/api/payments/1/history')->assertOk()->assertJsonCount(1);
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

    public function test_only_approved_date_can_change_without_reopening_other_edits(): void
    {
        DB::table('payments')->insert(array_merge($this->payload(), ['id' => 1, 'company_id' => 1, 'status' => 'approved']));
        foreach ([['amount_kopecks' => 1], ['payment_date' => '2026-06-02', 'purpose' => 'altered'], ['payment_date' => '2026-06-02', 'status' => 'draft']] as $payload) {
            $this->patchJson('/api/payments/1', $payload)->assertUnprocessable();
        }
        $this->patchJson('/api/payments/1', ['payment_date' => '2026-06-02'])->assertOk()
            ->assertJsonPath('payment_date', '2026-06-02')->assertJsonPath('status', 'approved');
        $this->deleteJson('/api/payments/1')->assertUnprocessable();
        $this->getJson('/api/payments/1')->assertOk()->assertJsonPath('amount_kopecks', 100);
        Sanctum::actingAs(new User(['name' => 'Manager', 'role' => 'manager', 'company_id' => 1]));
        $this->patchJson('/api/payments/1', ['payment_date' => '2026-06-03'])->assertForbidden();
        Sanctum::actingAs(new User(['name' => 'Admin', 'role' => 'admin', 'company_id' => 1]));
        foreach (['on_approval', 'in_registry', 'paid', 'rejected'] as $status) {
            DB::table('payments')->where('id', 1)->update(['status' => $status]);
            $this->patchJson('/api/payments/1', ['payment_date' => '2026-06-03'])->assertUnprocessable();
        }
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
