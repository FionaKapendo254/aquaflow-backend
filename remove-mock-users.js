const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('🔍 Checking current users...\n');

try {
  // Show all current users
  const users = db.prepare('SELECT * FROM users').all();
  console.log(`Found ${users.length} users:`);
  users.forEach(user => {
    console.log(`- ${user.name} (${user.email}) - Role: ${user.role}`);
  });

  // Delete the specific mock users
  const mockUsers = ['samuel odhiambo', 'grace wanjiku', 'peter kamau'];
  
  console.log('\n🗑️  Deleting mock users...');
  
  mockUsers.forEach(userName => {
    const result = db.prepare('DELETE FROM users WHERE name = ? COLLATE NOCASE').run(userName);
    if (result.changes > 0) {
      console.log(`✅ Deleted ${userName}`);
    } else {
      console.log(`ℹ️  User "${userName}" not found`);
    }
  });

  // Show remaining users
  const remainingUsers = db.prepare('SELECT * FROM users').all();
  console.log(`\n📊 Remaining users: ${remainingUsers.length}`);
  remainingUsers.forEach(user => {
    console.log(`- ${user.name} (${user.email}) - Role: ${user.role}`);
  });

  console.log('\n🎉 Mock user cleanup completed!');

} catch (error) {
  console.error('❌ Error:', error);
} finally {
  db.close();
}
