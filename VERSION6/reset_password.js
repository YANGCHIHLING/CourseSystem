const bcrypt = require('bcrypt');
const { run } = require('./db');

async function reset() {
    try {
        const h = await bcrypt.hash('Course2026!', 10);
        const result = await run("UPDATE Users SET password = ? WHERE account = ?", [h, 'S112001']);
        
        if (result.changes > 0) {
            console.log('Password updated successfully for S112001');
        } else {
            console.log('User not found or password unchanged');
        }
        process.exit(0);
    } catch(e) {
        console.error(e);
        process.exit(1);
    }
}

reset();
