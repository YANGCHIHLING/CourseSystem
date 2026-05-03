const { query, run } = require('./db');
const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');

// 生成隨機密碼 (10碼英數)
function generateRandomPassword(length = 10) {
    const charset = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let password = '';
    for (let i = 0; i < length; i++) {
        password += charset.charAt(Math.floor(Math.random() * charset.length));
    }
    return password;
}

async function randomizePasswords() {
    console.log('正在開始隨機化使用者密碼...');
    
    try {
        const users = await query('SELECT user_id, account FROM Users');
        const report = [];
        
        for (const user of users) {
            const rawPassword = generateRandomPassword(10);
            const hashedPassword = await bcrypt.hash(rawPassword, 10);
            
            await run('UPDATE Users SET password = ? WHERE user_id = ?', [hashedPassword, user.user_id]);
            
            report.push(`帳號: ${user.account.padEnd(10)} | 初始密碼: ${rawPassword}`);
        }
        
        // 寫入報告檔案
        const reportPath = path.join(__dirname, 'user_passwords.txt');
        fs.writeFileSync(reportPath, report.join('\n'), 'utf8');
        
        console.log(`成功隨機化 ${users.length} 位使用者的密碼！`);
        console.log(`對照清單已儲存至: ${reportPath}`);
        
        process.exit(0);
    } catch (err) {
        console.error('隨機化過程發生錯誤:', err.message);
        process.exit(1);
    }
}

randomizePasswords();
