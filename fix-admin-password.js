async function fixAdminPassword() {
  const Database = require('better-sqlite3');
  const path = require('path');
  const bcrypt = require('bcrypt');

  const dbPath = path.join(__dirname, 'database.sqlite');
  const db = new Database(dbPath);

  console.log('🔧 Fixing admin password hash...\n');

  try {
    // Hash the admin password
    const plainPassword = 'admin123';
    const hashedPassword = await bcrypt.hash(plainPassword, 10);
    
    // Update the admin user with hashed password
    const result = db.prepare('UPDATE users SET password = ? WHERE email = ?').run(hashedPassword, 'admin@system.com');
    
    if (result.changes > 0) {
      console.log('✅ Admin password updated with proper hash');
      console.log('📋 Login credentials:');
      console.log('  Email: admin@system.com');
      console.log('  Password: admin123');
      console.log('\n🎉 Admin account is now ready for login!');
    } else {
      console.log('❌ Admin user not found');
    }

  } catch (error) {
    console.error('❌ Error updating password:', error);
  } finally {
    db.close();
  }
}

// Run the function
fixAdminPassword();
