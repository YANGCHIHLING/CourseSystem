const bcrypt = require('bcrypt');
const { run, query } = require('./db');

async function resetAll() {
    try {
        const h = await bcrypt.hash('Course2026!', 10);
        await run("UPDATE Users SET password = ?", [h]);
        console.log('All passwords updated successfully');
        
        const rows = await query("SELECT u.account, u.role, s.name FROM Users u LEFT JOIN Students s ON u.user_id = s.user_id WHERE u.role = 'student'");
        console.log('Student Accounts:');
        console.table(rows);
        process.exit(0);
    } catch(e) {
        console.error(e);
        process.exit(1);
    }
}

resetAll();
