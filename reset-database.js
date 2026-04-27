const Database = require('better-sqlite3');
const path = require('path');

function resetDatabase() {
  console.log('🔄 Resetting AquaFlow Database...\n');
  
  const dbPath = path.join(__dirname, 'database.sqlite');
  const db = new Database(dbPath);
  
  try {
    // Start transaction for safety
    const transaction = db.transaction(() => {
      
      // 1. Get admin user info before deletion
      const adminUsers = db.prepare('SELECT * FROM users WHERE role = ?').all('admin');
      console.log(`Found ${adminUsers.length} admin user(s) to preserve:`);
      adminUsers.forEach(admin => {
        console.log(`  - ${admin.name} (${admin.email})`);
      });
      
      // 2. Backup admin users
      const adminData = adminUsers.map(admin => ({
        id: admin.id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        phone: admin.phone,
        address: admin.address,
        password: admin.password,
        createdAt: admin.createdAt
      }));
      
      // 3. Clear all tables (except users for now)
      console.log('\n🗑️  Clearing data from all tables...');
      
      // Clear dependent tables first (foreign key constraints)
      db.prepare('DELETE FROM notifications').run();
      console.log('✅ Cleared notifications');
      
      db.prepare('DELETE FROM payments').run();
      console.log('✅ Cleared payments');
      
      db.prepare('DELETE FROM bills').run();
      console.log('✅ Cleared bills');
      
      db.prepare('DELETE FROM usage_records').run();
      console.log('✅ Cleared usage records');
      
      db.prepare('DELETE FROM water_meters').run();
      console.log('✅ Cleared water meters');
      
      db.prepare('DELETE FROM alerts').run();
      console.log('✅ Cleared alerts');
      
      // 4. Clear all users except admins
      db.prepare('DELETE FROM users WHERE role != ?').run('admin');
      console.log('✅ Cleared all non-admin users');
      
      // 5. Reset auto-increment counters
      console.log('\n🔄 Resetting auto-increment counters...');
      
      // Get the max admin ID to set sequence
      const maxAdminId = db.prepare('SELECT MAX(CAST(SUBSTR(id, 2) AS INTEGER)) as maxId FROM users WHERE role = ?').get('admin');
      const nextId = (maxAdminId.maxId || 0) + 1;
      
      // Reset SQLite sequence
      db.prepare(`DELETE FROM sqlite_sequence WHERE name = 'users'`).run();
      db.prepare(`INSERT INTO sqlite_sequence (name, seq) VALUES ('users', ${nextId})`).run();
      
      console.log(`✅ Reset user ID sequence to start from ${nextId + 1}`);
      
      // 6. Verify admin users are still there
      const remainingAdmins = db.prepare('SELECT * FROM users WHERE role = ?').all('admin');
      console.log(`\n✅ Successfully preserved ${remainingAdmins.length} admin user(s):`);
      remainingAdmins.forEach(admin => {
        console.log(`  - ${admin.name} (${admin.email})`);
      });
      
      // 7. Show final database state
      console.log('\n📊 Final Database State:');
      const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();
      const meterCount = db.prepare('SELECT COUNT(*) as count FROM water_meters').get();
      const billCount = db.prepare('SELECT COUNT(*) as count FROM bills').get();
      const paymentCount = db.prepare('SELECT COUNT(*) as count FROM payments').get();
      const notificationCount = db.prepare('SELECT COUNT(*) as count FROM notifications').get();
      const alertCount = db.prepare('SELECT COUNT(*) as count FROM alerts').get();
      const usageCount = db.prepare('SELECT COUNT(*) as count FROM usage_records').get();
      
      console.log(`  Users: ${userCount.count} (all admins)`);
      console.log(`  Water Meters: ${meterCount.count}`);
      console.log(`  Bills: ${billCount.count}`);
      console.log(`  Payments: ${paymentCount.count}`);
      console.log(`  Notifications: ${notificationCount.count}`);
      console.log(`  Alerts: ${alertCount.count}`);
      console.log(`  Usage Records: ${usageCount.count}`);
      
    });
    
    // Execute the transaction
    transaction();
    
    console.log('\n🎉 Database reset completed successfully!');
    console.log('✅ Admin accounts preserved');
    console.log('✅ All other data cleared');
    console.log('✅ Ready for fresh start');
    
  } catch (error) {
    console.error('❌ Error resetting database:', error);
    throw error;
  } finally {
    db.close();
  }
}

// Run the reset
resetDatabase();
