const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('🌱 Creating Demo Data for AquaFlow...\n');

try {
  // Create demo users
  console.log('👥 Creating demo users...');
  
  const demoUsers = [
    {
      id: 'u1774287701403',
      name: 'Khamis Salim Aziz',
      email: 'khamis.aziz@example.com',
      password: '$2b$10$rOzJqQjQjQjQjQjQjQjQjOzJqQjQjQjQjQjQjQjQjQjQjQjQjQjQjQjQjQ', // hashed password
      role: 'customer',
      phone: '+254712345678',
      address: 'Lumumba Flats, House 35, Roysambu',
      createdAt: new Date().toISOString()
    },
    {
      id: 'u1774287701404',
      name: 'John Doe',
      email: 'john.doe@example.com',
      password: '$2b$10$rOzJqQjQjQjQjQjQjQjQjOzJqQjQjQjQjQjQjQjQjQjQjQjQjQjQjQjQjQ',
      role: 'customer',
      phone: '+254712345679',
      address: 'Nairobi West, House 12',
      createdAt: new Date().toISOString()
    },
    {
      id: 'admin123',
      name: 'System Admin',
      email: 'admin@aquaflow.com',
      password: '$2b$10$rOzJqQjQjQjQjQjQjQjQjOzJqQjQjQjQjQjQjQjQjQjQjQjQjQjQjQjQjQ',
      role: 'admin',
      phone: '+254712345680',
      address: 'AquaFlow Office',
      createdAt: new Date().toISOString()
    }
  ];

  demoUsers.forEach(user => {
    db.prepare(`
      INSERT OR IGNORE INTO users (id, name, email, password, role, phone, address, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(user.id, user.name, user.email, user.password, user.role, user.phone, user.address, user.createdAt);
  });

  console.log(`✅ Created ${demoUsers.length} demo users`);

  // Create demo meters
  console.log('\n🔌 Creating demo meters...');
  
  const demoMeters = [
    {
      id: 'm1774289235998',
      serialNumber: 'MET-001',
      userId: 'u1774287701403',
      location: 'ROYSAMBU, lumumba flats, house 35',
      installDate: '2024-01-15',
      status: 'active',
      lastReading: 0
    },
    {
      id: 'm1774289235999',
      serialNumber: 'MET-002',
      userId: 'u1774287701404',
      location: 'Nairobi West, House 12',
      installDate: '2024-01-20',
      status: 'active',
      lastReading: 0
    }
  ];

  demoMeters.forEach(meter => {
    db.prepare(`
      INSERT OR IGNORE INTO water_meters (id, serialNumber, userId, location, installDate, status, lastReading)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(meter.id, meter.serialNumber, meter.userId, meter.location, meter.installDate, meter.status, meter.lastReading);
  });

  console.log(`✅ Created ${demoMeters.length} demo meters`);

  // Create demo monthly usage records
  console.log('\n📊 Creating demo monthly usage records...');
  
  const demoUsage = [
    {
      id: 'mu1774289236001',
      meterId: 'm1774289235998',
      userId: 'u1774287701403',
      month: '2026-02',
      year: 2026,
      monthNumber: 2,
      totalVolume: 15000,
      averageFlowRate: 3.5,
      createdAt: new Date().toISOString()
    },
    {
      id: 'mu1774289236002',
      meterId: 'm1774289235999',
      userId: 'u1774287701404',
      month: '2026-02',
      year: 2026,
      monthNumber: 2,
      totalVolume: 12000,
      averageFlowRate: 2.8,
      createdAt: new Date().toISOString()
    },
    {
      id: 'mu1774289236003',
      meterId: 'm1774289235998',
      userId: 'u1774287701403',
      month: '2026-01',
      year: 2026,
      monthNumber: 1,
      totalVolume: 13500,
      averageFlowRate: 3.2,
      createdAt: new Date().toISOString()
    }
  ];

  demoUsage.forEach(usage => {
    db.prepare(`
      INSERT OR IGNORE INTO monthly_usage (id, meterId, userId, month, year, monthNumber, totalVolume, averageFlowRate, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(usage.id, usage.meterId, usage.userId, usage.month, usage.year, usage.monthNumber, usage.totalVolume, usage.averageFlowRate, usage.createdAt);
  });

  console.log(`✅ Created ${demoUsage.length} demo monthly usage records`);

  // Verify the data
  console.log('\n🔍 Verifying created data...');
  
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();
  const meterCount = db.prepare('SELECT COUNT(*) as count FROM water_meters').get();
  const usageCount = db.prepare('SELECT COUNT(*) as count FROM monthly_usage').get();

  console.log(`📊 Final counts: Users: ${userCount.count}, Meters: ${meterCount.count}, Monthly Usage: ${usageCount.count}`);

  // Show sample monthly usage for February 2026
  const febUsage = db.prepare(`
    SELECT mu.*, u.name as userName, m.serialNumber as meterNumber
    FROM monthly_usage mu
    JOIN users u ON mu.userId = u.id
    JOIN water_meters m ON mu.meterId = m.id
    WHERE mu.month = '2026-02' AND mu.year = 2026
  `).all();

  console.log('\n📈 February 2026 Usage Records:');
  febUsage.forEach(record => {
    console.log(`  ${record.userName} - ${record.meterNumber}: ${record.totalVolume.toLocaleString()} L`);
  });

  console.log('\n🎉 Demo data creation completed!');
  console.log('📝 You can now test bill generation with:');
  console.log('   - Customer: Khamis Salim Aziz');
  console.log('   - Month: February 2026');
  console.log('   - Expected Volume: 15,000 L');

} catch (error) {
  console.error('❌ Error creating demo data:', error);
} finally {
  db.close();
}
