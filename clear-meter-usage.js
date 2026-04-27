const Database = require('better-sqlite3');
const path = require('path');

// Database path
const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('🔧 Usage Records Cleanup Tool');

// Get meter ID from command line arguments
const meterId = process.argv[2];

if (!meterId) {
  console.log('❌ Please provide a meter ID');
  console.log('Usage: node clear-meter-usage.js <meterId>');
  console.log('Example: node clear-meter-usage.js m1774289235997');
  process.exit(1);
}

try {
  console.log(`🔍 Looking for usage records for meter: ${meterId}`);

  // Check if meter exists
  const meter = db.prepare('SELECT id, serialNumber, location FROM water_meters WHERE id = ?').get(meterId);
  if (!meter) {
    console.log('❌ Meter not found');
    process.exit(1);
  }

  console.log(`📋 Meter found: ${meter.serialNumber} - ${meter.location}`);

  // Check for related usage records
  const dailyUsageCount = db.prepare('SELECT COUNT(*) as count FROM usage_records WHERE meterId = ?').get(meterId).count;
  const monthlyUsageCount = db.prepare('SELECT COUNT(*) as count FROM monthly_usage WHERE meterId = ?').get(meterId).count;

  console.log(`📊 Usage records found:`);
  console.log(`   Daily usage records: ${dailyUsageCount}`);
  console.log(`   Monthly usage records: ${monthlyUsageCount}`);

  if (dailyUsageCount === 0 && monthlyUsageCount === 0) {
    console.log('✅ No usage records found. Meter can be safely deleted.');
  } else {
    console.log('\n🧹 Deleting usage records...');
    
    // Delete daily usage records
    const dailyDeleted = db.prepare('DELETE FROM usage_records WHERE meterId = ?').run(meterId);
    console.log(`✅ Deleted ${dailyDeleted.changes} daily usage records`);

    // Delete monthly usage records
    const monthlyDeleted = db.prepare('DELETE FROM monthly_usage WHERE meterId = ?').run(meterId);
    console.log(`✅ Deleted ${monthlyDeleted.changes} monthly usage records`);

    console.log('\n🎉 All usage records deleted successfully!');
    console.log('📝 Meter can now be safely deleted.');
  }

} catch (error) {
  console.error('❌ Error:', error);
} finally {
  db.close();
}
