/**
 * migrate_super_admin.js
 * 設定 T112001 為 super_admin，並新增 T112002 為 super_admin
 */
const { get, run } = require('./db');
const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');

function generatePassword(length = 12) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
    let pw = '';
    for (let i = 0; i < length; i++) pw += chars[Math.floor(Math.random() * chars.length)];
    return pw;
}

(async () => {
    try {
        // 1. 升級 T112001 為 super_admin
        await run("UPDATE Users SET role = 'super_admin' WHERE account = 'T112001'");
        console.log('✅ T112001 已升級為 super_admin');

        // 2. 新增 T112002 為 super_admin
        const existing = await get("SELECT user_id FROM Users WHERE account = 'T112002'");
        let t112002Pwd = '';
        if (!existing) {
            t112002Pwd = generatePassword();
            const hashed = await bcrypt.hash(t112002Pwd, 10);
            await run("INSERT INTO Users (account, password, role, status) VALUES ('T112002', ?, 'super_admin', 'active')", [hashed]);
            console.log(`✅ T112002 已新增為 super_admin，密碼: ${t112002Pwd}`);

            // 寫入 admin_passwords.txt
            const adminFile = path.join(__dirname, 'admin_passwords.txt');
            const line = `帳號: T112002    | 目前密碼: ${t112002Pwd}\n`;
            fs.appendFileSync(adminFile, line, 'utf8');
            console.log('✅ 已寫入 admin_passwords.txt');
        } else {
            console.log('ℹ️ T112002 已存在，跳過新增');
        }

        console.log('\n✅ 遷移完成！');
        process.exit(0);
    } catch (err) {
        console.error('❌ 遷移失敗:', err.message);
        process.exit(1);
    }
})();
