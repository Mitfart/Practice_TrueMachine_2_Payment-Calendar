<?php

namespace App\Http\Controllers;

use App\Models\Item;
use Illuminate\Http\Request;

class ItemController extends Controller
{
    public function index(Request $request)
    {
        return Item::where('company_id', $this->companyId($request))->get();
    }

    public function store(Request $request)
    {
        $companyId = $this->companyId($request);
        $validated = $request->validate([
            'name' => 'required|string|max:255',
            'type' => 'required|in:income,expense',
        ]);

        $validated['company_id'] = $companyId;
        return Item::create($validated);
    }

    public function show(Request $request, Item $item)
    {
        $this->assertCompany($request, $item);
        return $item;
    }

    public function update(Request $request, Item $item)
    {
        $this->assertCompany($request, $item);
        $validated = $request->validate([
            'name' => 'sometimes|string|max:255',
            'type' => 'sometimes|in:income,expense',
        ]);

        abort_if(isset($validated['type']) && $validated['type'] !== $item->type, 422, 'Тип статьи нельзя изменить; создайте новую статью');
        $item->update($validated);
        return $item;
    }

    public function destroy(Request $request, Item $item)
    {
        $this->assertCompany($request, $item);
        $item->delete();
        return response()->noContent();
    }

    private function companyId(Request $request): int
    {
        $companyId = $request->user()->company_id;
        abort_if($companyId === null, 403, 'Компания пользователя не задана');

        return (int) $companyId;
    }

    private function assertCompany(Request $request, Item $item): int
    {
        $companyId = $this->companyId($request);
        abort_unless($item->company_id !== null && (int) $item->company_id === $companyId, 404);

        return $companyId;
    }
}
