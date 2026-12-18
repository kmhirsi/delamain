<?php

require '/app/vendor/autoload.php';
$app = require '/app/bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();

$email = getenv('WALK_EMAIL');
$user = App\Models\User::updateOrCreate(
    ['email' => $email],
    ['name' => 'Walk', 'password' => getenv('WALK_PASSWORD'), 'email_verified_at' => now()],
);

echo json_encode([[
    'kind' => 'data',
    'what' => "an account {$email} with a password only the walk knows",
    'how' => 'App\\Models\\User::updateOrCreate, from walk/seed-user.php, after the repo\'s own seeder',
    'where' => 'the users table of the MySQL stand-in',
    'id' => $user->id,
    'leaves' => 'never: the database is a throwaway container on an internal network',
]], JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), "\n";
