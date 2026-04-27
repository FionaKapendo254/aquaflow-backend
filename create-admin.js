const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('👤 Creating admin user...\n');

try {
  // Check if users table exists, create it if not
  const tableExists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
  
  if (!tableExists) {
    console.log('📋 Creating users table...');
    db.prepare(`
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'customer',
        phone TEXT,
        address TEXT,
        createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `).run();
    console.log('✅ Users table created');
  }

  // Admin user details
  const adminUser = {
    id: 'U001',
    name: 'System Administrator',
    email: 'admin@system.com',
    password: 'admin123', // You should change this
    role: 'admin',
    phone: '+254700000000',
    address: 'System Office'
  };

  // Insert admin user
  const result = db.prepare(`
    INSERT INTO users (id, name, email, password, role, phone, address, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `).run(
    adminUser.id,
    adminUser.name,
    adminUser.email,
    adminUser.password,
    adminUser.role,
    adminUser.phone,
    adminUser.address
  );

  console.log('✅ Admin user created successfully!');
  console.log('\n📋 Admin Details:');
  console.log(`  Name: ${adminUser.name}`);
  console.log(`  Email: ${adminUser.email}`);
  console.log(`  Password: ${adminUser.password}`);
  console.log(`  Role: ${adminUser.role}`);
  console.log(`  Phone: ${adminUser.phone}`);
  console.log(`  Address: ${adminUser.address}`);
  
  console.log('\n⚠️  IMPORTANT: Please change the default password for security!');
  console.log('🎉 Admin account ready for use');

} catch (error) {
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    console.log('❌ Admin user with this email already exists');
  } else {
    console.error('❌ Error creating admin:', error);
  }
} finally {
  db.close();
}
