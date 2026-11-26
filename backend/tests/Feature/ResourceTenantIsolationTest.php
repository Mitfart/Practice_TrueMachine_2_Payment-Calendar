<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ResourceTenantIsolationTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        // The schema exists exclusively in memory; never migrate the developer database.
        config(['database.default' => 'sqlite', 'database.connections.sqlite.database' => ':memory:', 'database.connections.sqlite.url' => null]);
        DB::purge('sqlite');
        foreach (['accounts', 'counterparties', 'items'] as $table) {
            Schema::create($table, function (Blueprint $table) {
                $table->id();
                $table->unsignedBigInteger('company_id')->nullable();
                $table->string('name');
                $table->timestamps();
            });
            DB::table($table)->insert([
                ['id' => 1, 'company_id' => 1, 'name' => 'own'],
                ['id' => 2, 'company_id' => 2, 'name' => 'foreign'],
                ['id' => 3, 'company_id' => null, 'name' => 'unassigned'],
            ]);
        }
        Schema::table('items', fn (Blueprint $table) => $table->string('type')->default('income'));
        Schema::create('incomes', function (Blueprint $table) {
            $table->id();
            $table->unsignedBigInteger('company_id')->nullable();
            $table->unsignedBigInteger('account_id');
            $table->unsignedBigInteger('counterparty_id');
            $table->unsignedBigInteger('item_id');
            $table->bigInteger('amount_kopecks');
            $table->date('income_date');
            $table->timestamps();
        });
        DB::table('incomes')->insert([
            array_merge($this->payload(), ['id' => 1, 'company_id' => 1]),
            array_merge($this->payload(), ['id' => 2, 'company_id' => 2]),
            array_merge($this->payload(), ['id' => 3, 'company_id' => null]),
        ]);
        Sanctum::actingAs(new User(['name' => 'Test', 'role' => 'admin', 'company_id' => 1]));
    }

    private function payload(): array
    {
        return ['account_id' => 1, 'counterparty_id' => 1, 'item_id' => 1, 'amount_kopecks' => 100, 'income_date' => '2026-06-01'];
    }

    public function test_foreign_objects_cannot_be_read_updated_or_deleted(): void
    {
        foreach (['accounts', 'counterparties', 'items', 'incomes'] as $resource) {
            $this->getJson("/api/$resource")->assertOk()->assertJsonCount(1);
            $this->getJson("/api/$resource/1")->assertOk();
            $this->getJson("/api/$resource/2")->assertNotFound();
            $this->patchJson("/api/$resource/2", ['name' => 'changed', 'amount_kopecks' => 999])->assertNotFound();
            $this->deleteJson("/api/$resource/2")->assertNotFound();
            $this->assertDatabaseHas($resource, ['id' => 2, 'company_id' => 2]);
        }
    }

    public function test_income_links_are_checked_on_create_and_update(): void
    {
        foreach (['account_id', 'counterparty_id', 'item_id'] as $field) {
            $this->postJson('/api/incomes', array_merge($this->payload(), [$field => 2]))->assertUnprocessable()->assertJsonValidationErrors($field);
            $this->patchJson('/api/incomes/1', [$field => 2])->assertUnprocessable()->assertJsonValidationErrors($field);
        }
        $this->assertDatabaseHas('incomes', array_merge(['id' => 1], $this->payload()));
        $this->postJson('/api/incomes', $this->payload())->assertSuccessful();
        $this->patchJson('/api/incomes/1', ['amount_kopecks' => 200])->assertOk()->assertJsonPath('amount_kopecks', 200);
    }

    public function test_historical_foreign_income_links_are_not_exposed(): void
    {
        DB::table('incomes')->where('id', 1)->update(['account_id' => 2, 'counterparty_id' => 2, 'item_id' => 2]);
        foreach (['/api/incomes/1', '/api/incomes'] as $url) {
            $prefix = $url === '/api/incomes' ? '0.' : '';
            $this->getJson($url)->assertOk()->assertJsonPath($prefix.'account', null)->assertJsonPath($prefix.'counterparty', null)->assertJsonPath($prefix.'item', null);
        }
    }

    public function test_user_without_company_is_denied_all_operations(): void
    {
        Sanctum::actingAs(new User(['name' => 'Unassigned', 'role' => 'admin', 'company_id' => null]));
        foreach (['accounts', 'counterparties', 'items', 'incomes'] as $resource) {
            $this->getJson("/api/$resource")->assertForbidden();
            $this->postJson("/api/$resource", [])->assertForbidden();
            $this->getJson("/api/$resource/3")->assertForbidden();
            $this->patchJson("/api/$resource/3", [])->assertForbidden();
            $this->deleteJson("/api/$resource/3")->assertForbidden();
            $this->assertDatabaseHas($resource, ['id' => 3, 'company_id' => null]);
        }
    }
}
