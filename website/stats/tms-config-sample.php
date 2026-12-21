<?php
// The database login for the website's page counter (count.php).
//
// 1. Copy this file and name the copy tms-config.php.
// 2. Fill in the four values from one.com's control panel (the database's page).
// 3. Upload it OUTSIDE the tms folder: see README.md next to this file.
//
// Never put the filled-in copy in the repository: it's public.

return [
    'host' => 'database_host_here',
    'database' => 'database_name_here',
    'user' => 'username_here',
    // Single quotes, so a $ in the password is fine. A ' or \ in it needs a \ in front.
    'password' => 'password_here',
];
