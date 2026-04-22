const { query, run } = require('./db');
const bcrypt = require('bcrypt');

async function hashPasswords() {
    console.log('Starting Password Hashing Migration...');
    
    try {
        const users = await query("SELECT user_id, password FROM Users");
        console.log(`Found ${users.length} users to process.`);

        for (const user of users) {
            // Check if password is already hashed (bcrypt hashes start with $2)
            if (user.password && user.password.startsWith('$2')) {
                // console.log(`User ${user.user_id} already has a hashed password.`);
                continue;
            }

            const saltRounds = 10;
            const hashedPassword = await bcrypt.hash(user.password, saltRounds);

            await run("UPDATE Users SET password = ? WHERE user_id = ?", [hashedPassword, user.user_id]);
            
            console.log(`Hashed password for user_id: ${user.user_id}`);
        }
        console.log('Password Hashing Migration Complete.');
    } catch (err) {
        console.error('Migration failed:', err.message);
    }
    process.exit(0);
}

hashPasswords().catch(err => {
    console.error(err);
    process.exit(1);
});
