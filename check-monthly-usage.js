const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('🔍 Checking monthly usage data...\n');

try {
  // Check all monthly usage records
  const allUsage = db.prepare('SELECT * FROM monthly_usage').all();
  
  console.log('📊 Total monthly usage records:', allUsage.length);
  
  if (allUsage.length > 0) {
    console.log('\n📋 All Monthly Usage Records:');
    allUsage.forEach((usage, i) => {
      if (i < 5) { // Show first 5 records
        console.log(`  ${i + 1}. User: ${usage.userId} | Month: ${usage.month}/${usage.year} | Volume: ${usage.totalVolume}L`);
      }
    });
    
    if (allUsage.length > 5) {
      console.log(`  ... and ${allUsage.length - 5} more records`);
    }
  } else {
    console.log('\n❌ No monthly usage records found in database');
    console.log('\n💡 This is why bill generation is failing');
    console.log('\n🔧 To fix this, you need to:');
    console.log('   1. Add monthly usage records for customers');
    console.log('   2. Use the "Add Usage" dialog in the system');
    console.log('   3. Ensure meters are installed for customers');
  }

} catch (error) {
  console.error('❌ Error:', error);
} finally {
  db.close();
}
