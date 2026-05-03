const { query, run } = require('./db');
const bcrypt = require('bcrypt');

async function hashPasswords() {
    try {
        const rows = await query("SELECT user_id, password FROM Users WHERE password NOT LIKE '$2%' AND password IS NOT NULL");
        
        let count = 0;
        for (const user of rows) {
            const hashedPassword = await bcrypt.hash(user.password, 10);
            await run("UPDATE Users SET password = ? WHERE user_id = ?", [hashedPassword, user.user_id]);
            count++;
        }
        console.log(`Successfully protected ${count} user passwords with bcrypt hashing!`);
        process.exit(0);
    } catch (err) {
        console.error('Error hashing passwords:', err);
        process.exit(1);
    }
}

hashPasswords();
