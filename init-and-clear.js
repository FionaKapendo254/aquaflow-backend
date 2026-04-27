const Database = require('better-sqlite3');
const path = require('path');

// Database path
const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('🔧 Initializing database and clearing data...');

try {
  // Initialize database with the same schema as the server
  console.log('📋 Creating database tables...');
  
  // Create users table
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'employee', 'customer')),
      phone TEXT,
      address TEXT,
      createdAt TEXT NOT NULL
    )
  `);

  // Create water_meters table
  db.exec(`
    CREATE TABLE IF NOT EXISTS water_meters (
      id TEXT PRIMARY KEY,
      serialNumber TEXT UNIQUE NOT NULL,
      userId TEXT NOT NULL,
      location TEXT,
      installDate TEXT,
      status TEXT DEFAULT 'active',
      lastReading INTEGER DEFAULT 0,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Create usage_records table
  db.exec(`
    CREATE TABLE IF NOT EXISTS usage_records (
      id TEXT PRIMARY KEY,
      meterId TEXT NOT NULL,
      userId TEXT NOT NULL,
      date TEXT NOT NULL,
      volume INTEGER NOT NULL,
      flowRate REAL NOT NULL,
      FOREIGN KEY (meterId) REFERENCES water_meters(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(meterId, date)
    )
  `);

  // Create monthly_usage table
  db.exec(`
    CREATE TABLE IF NOT EXISTS monthly_usage (
      id TEXT PRIMARY KEY,
      meterId TEXT NOT NULL,
      userId TEXT NOT NULL,
      month TEXT NOT NULL,
      year INTEGER NOT NULL,
      monthNumber INTEGER NOT NULL,
      totalVolume INTEGER NOT NULL,
      averageFlowRate REAL NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (meterId) REFERENCES water_meters(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(meterId, month)
    )
  `);

  // Create bills table
  db.exec(`
    CREATE TABLE IF NOT EXISTS bills (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      periodStart TEXT NOT NULL,
      periodEnd TEXT NOT NULL,
      consumption INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('paid', 'unpaid', 'overdue')),
      createdAt TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  // Create payments table
  db.exec(`
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      billId TEXT,
      userId TEXT NOT NULL,
      amount INTEGER NOT NULL,
      method TEXT NOT NULL,
      reference TEXT,
      date TEXT NOT NULL,
      FOREIGN KEY (billId) REFERENCES bills(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  console.log('✅ Database tables created successfully');

  // Now clear all usage-related data
  console.log('🧹 Clearing all usage records...');
  
  const dailyDeleted = db.prepare('DELETE FROM usage_records').run();
  console.log(`✅ Deleted ${dailyDeleted.changes} daily usage records`);

  const monthlyDeleted = db.prepare('DELETE FROM monthly_usage').run();
  console.log(`✅ Deleted ${monthlyDeleted.changes} monthly usage records`);

  const billsDeleted = db.prepare('DELETE FROM bills').run();
  console.log(`✅ Deleted ${billsDeleted.changes} bills`);

  const paymentsDeleted = db.prepare('DELETE FROM payments').run();
  console.log(`✅ Deleted ${paymentsDeleted.changes} payments`);

  // Verify the cleanup
  const dailyCount = db.prepare('SELECT COUNT(*) as count FROM usage_records').get();
  const monthlyCount = db.prepare('SELECT COUNT(*) as count FROM monthly_usage').get();
  const billsCount = db.prepare('SELECT COUNT(*) as count FROM bills').get();
  const paymentsCount = db.prepare('SELECT COUNT(*) as count FROM payments').get();

  console.log('📊 Cleanup verification:');
  console.log(`   Daily usage records remaining: ${dailyCount.count}`);
  console.log(`   Monthly usage records remaining: ${monthlyCount.count}`);
  console.log(`   Bills remaining: ${billsCount.count}`);
  console.log(`   Payments remaining: ${paymentsCount.count}`);

  console.log('🎉 Database initialization and cleanup completed!');
  console.log('📝 System is now ready for fresh monthly usage data entry.');

} catch (error) {
  console.error('❌ Error during initialization/cleanup:', error);
} finally {
  db.close();
}
