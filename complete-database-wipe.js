const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

console.log('🔥 COMPLETE DATABASE DESTRUCTION STARTED...\n');

const dbPath = path.join(__dirname, 'database.sqlite');

try {
  // Close any existing connections
  let db;
  try {
    db = new Database(dbPath);
    console.log('📋 Current database state:');
    
    // Get all tables
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    console.log('Tables found:', tables.map(t => t.name));
    
    // Show record counts
    tables.forEach(table => {
      try {
        const count = db.prepare(`SELECT COUNT(*) as count FROM ${table.name}`).get();
        console.log(`  ${table.name}: ${count.count} records`);
      } catch (e) {
        console.log(`  ${table.name}: Unable to count records`);
      }
    });
    
    db.close();
  } catch (e) {
    console.log('Database not accessible or corrupted');
  }
  
  // Delete the database file completely
  console.log('\n🗑️  Deleting database file...');
  if (fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
    console.log('✅ Database file deleted successfully');
  } else {
    console.log('ℹ️  Database file does not exist');
  }
  
  // Create fresh empty database
  console.log('\n🆕 Creating fresh empty database...');
  const freshDb = new Database(dbPath);
  
  // Verify it's empty
  const tables = freshDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  console.log(`✅ Fresh database created with ${tables.length} tables`);
  
  freshDb.close();
  
  console.log('\n🎉 COMPLETE DATABASE DESTRUCTION FINISHED!');
  console.log('📝 Database is now completely empty');
  console.log('🔄 You will need to run database initialization scripts to recreate tables');
  
} catch (error) {
  console.error('❌ Error during database destruction:', error);
  if (db) db.close();
}
