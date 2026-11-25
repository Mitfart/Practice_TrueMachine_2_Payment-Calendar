<?php

namespace Tests\Feature;

use App\Http\Middleware\CheckRole;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

class ThreeRoleRouteAuthorizationTest extends TestCase
{
    public function test_role_matrix_is_enforced_by_routes(): void
    {
        $cases = [
            ['POST', '/api/payments', ['initiator', 'treasurer', 'admin']],
            ['POST', '/api/payments/1/submit', ['initiator', 'treasurer', 'admin']],
            ['POST', '/api/payments/1/decide', ['manager', 'admin']],
            ['POST', '/api/registries', ['initiator', 'treasurer', 'admin']],
            ['POST', '/api/registries/1/mark-paid', ['initiator', 'treasurer', 'admin']],
            ['GET', '/api/registries/1/export', ['initiator', 'treasurer', 'admin']],
            ['POST', '/api/incomes', ['initiator', 'treasurer', 'admin']],
            ['POST', '/api/users', ['admin']],
            ['GET', '/api/users', ['admin']],
            ['POST', '/api/accounts', ['admin']],
            ['POST', '/api/counterparties', ['admin']],
            ['POST', '/api/items', ['admin']],
        ];

        foreach ($cases as [$method, $uri, $allowed]) {
            $request = Request::create($uri, $method);
            $route = Route::getRoutes()->match($request);
            $middleware = $route->gatherMiddleware();
            $this->assertContains('auth:sanctum', $middleware, $uri);
            $roleMiddleware = collect($middleware)->first(fn ($value) => str_starts_with($value, 'role:'));
            $this->assertNotNull($roleMiddleware, $uri);
            $roles = explode(',', substr($roleMiddleware, 5));

            foreach (['initiator', 'treasurer', 'manager', 'admin'] as $role) {
                $user = new User(['role' => $role]);
                $request->setUserResolver(fn () => $user);
                $response = (new CheckRole)->handle($request, fn () => response('', 204), ...$roles);
                $this->assertSame(in_array($role, $allowed, true) ? 204 : 403, $response->getStatusCode(), "$method $uri: $role");
            }
        }
    }
}
