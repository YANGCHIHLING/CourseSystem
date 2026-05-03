const { query } = require('./db');

async function checkSchema() {
    try {
        const tablesResult = await query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
        const tables = tablesResult.map(t => t.name);
        
        console.log("Found Tables: ", tables);
        
        for(const tableName of tables) {
            const colsResult = await query(`PRAGMA table_info(${tableName})`);
            console.log(`\nTable [${tableName}] schema:`);
            console.table(colsResult);
        }
        process.exit(0);
    } catch(err) {
        console.error("Error checking schema:", err);
        process.exit(1);
    }
}

checkSchema();
