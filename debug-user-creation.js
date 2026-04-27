const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('🔍 Debug User Creation Issue...\n');

try {
  // Check current users
  const currentUsers = db.prepare('SELECT * FROM users').all();
  console.log('📊 Current Users:');
  currentUsers.forEach(user => {
    console.log(`  ${user.name} (${user.email}) - ${user.role}`);
  });

  // Test user creation with sample data
  console.log('\n🧪 Testing User Creation with Sample Data:');
  
  const sampleUserData = {
    name: 'Test Customer',
    email: 'test@example.com',
    password: 'password123',
    role: 'customer',
    phone: '+254712345679',
    address: 'Test Address'
  };

  console.log('📝 Sample Data:', sampleUserData);

  // Check validation
  const requiredFields = ['name', 'email', 'password', 'role', 'phone', 'address'];
  const missingFields = requiredFields.filter(field => !sampleUserData[field]);
  
  if (missingFields.length > 0) {
    console.log('❌ Missing Fields:', missingFields);
  } else {
    console.log('✅ All required fields present');
  }

  // Check if email already exists
  const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(sampleUserData.email);
  if (existingUser) {
    console.log('❌ Email already exists:', sampleUserData.email);
  } else {
    console.log('✅ Email is available');
  }

  // Check role validation
  const validRoles = ['admin', 'manager', 'customer'];
  if (validRoles.includes(sampleUserData.role)) {
    console.log('✅ Role is valid:', sampleUserData.role);
  } else {
    console.log('❌ Invalid role:', sampleUserData.role);
  }

  console.log('\n💡 Possible Issues:');
  console.log('1. Frontend not sending all required fields');
  console.log('2. Authentication token missing/invalid');
  console.log('3. User role permissions issue');
  console.log('4. Network connectivity issue');

} catch (error) {
  console.error('❌ Error:', error);
} finally {
  db.close();
}
