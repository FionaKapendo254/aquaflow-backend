const Database = require('better-sqlite3');
const path = require('path');

// Database path
const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('🧹 Checking and clearing database...');

try {
  // Check what tables exist
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  console.log('📋 Available tables:', tables.map(t => t.name));

  // Clear usage_records if it exists
  if (tables.some(t => t.name === 'usage_records')) {
    const dailyDeleted = db.prepare('DELETE FROM usage_records').run();
    console.log(`✅ Deleted ${dailyDeleted.changes} daily usage records`);
  } else {
    console.log('ℹ️  No daily usage records table found');
  }

  // Clear monthly_usage if it exists
  if (tables.some(t => t.name === 'monthly_usage')) {
    const monthlyDeleted = db.prepare('DELETE FROM monthly_usage').run();
    console.log(`✅ Deleted ${monthlyDeleted.changes} monthly usage records`);
  } else {
    console.log('ℹ️  No monthly usage records table found');
  }

  // Clear bills if it exists
  if (tables.some(t => t.name === 'bills')) {
    const billsDeleted = db.prepare('DELETE FROM bills').run();
    console.log(`✅ Deleted ${billsDeleted.changes} bills`);
  } else {
    console.log('ℹ️  No bills table found');
  }

  // Clear payments if it exists
  if (tables.some(t => t.name === 'payments')) {
    const paymentsDeleted = db.prepare('DELETE FROM payments').run();
    console.log(`✅ Deleted ${paymentsDeleted.changes} payments`);
  } else {
    console.log('ℹ️  No payments table found');
  }

  console.log('🎉 Database cleanup completed!');
  console.log('📝 System is now ready for fresh data entry.');

} catch (error) {
  console.error('❌ Error during cleanup:', error);
} finally {
  db.close();
}
