const { query, run, get } = require('./db');
const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');

async function generateTeachers() {
    console.log('--- Database Update Starting ---');

    try {
        // 1. Delete Seminar courses
        console.log('Deleting Seminar courses...');
        // Find course IDs first to cleanup offerings if needed (though SQLite Cascade should handle it if defined, but better safe)
        const coursesToDelete = await query("SELECT course_id FROM Courses WHERE course_name LIKE '%專題討論%'");
        for (const c of coursesToDelete) {
            await run("DELETE FROM Course_Offering WHERE course_id = ?", [c.course_id]);
            await run("DELETE FROM Courses WHERE course_id = ?", [c.course_id]);
        }
        console.log('Seminar courses deleted.');

        // 2. Generate 10 Teachers
        console.log('Generating 10 teacher accounts...');
        const teachers = [];
        const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*';
        
        for (let i = 1; i <= 10; i++) {
            const account = `T112${i.toString().padStart(3, '0')}`;
            let password = '';
            for (let j = 0; j < 10; j++) {
                password += chars.charAt(Math.floor(Math.random() * chars.length));
            }
            
            const hashedPassword = await bcrypt.hash(password, 10);
            
            // Insert into Users
            const result = await run("INSERT INTO Users (account, password, role) VALUES (?, ?, 'staff')", [account, hashedPassword]);
            const userId = result.id;
            
            // Insert into Staff
            await run("INSERT INTO Staff (user_id, department) VALUES (?, '行政中心')", [userId]);
            
            teachers.push({ account, password });
        }

        // 3. Save to file
        const filePath = path.join(__dirname, 'teacher_passwords.txt');
        const content = teachers.map(t => `帳號: ${t.account} | 密碼: ${t.password}`).join('\n');
        fs.writeFileSync(filePath, content);
        console.log(`Teacher accounts generated. Saved to ${filePath}`);

        console.log('--- Database Update Complete ---');
    } catch (err) {
        console.error('Error during database update:', err.message);
    }
    process.exit(0);
}

generateTeachers();
