<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('payment_history', function (Blueprint $table) {
            $table->id();
            // No payment FK: the history must survive deleting a draft.
            $table->unsignedBigInteger('payment_id');
            $table->unsignedBigInteger('company_id');
            $table->unsignedBigInteger('actor_id')->nullable();
            $table->string('event');
            $table->json('before')->nullable();
            $table->json('after')->nullable();
            $table->text('comment')->nullable();
            $table->timestamp('created_at');
            $table->index(['company_id', 'payment_id', 'id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('payment_history');
    }
};
