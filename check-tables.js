const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
console.log('Available tables:', tables.map(t => t.name));

const notificationsTable = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='notifications'").get();
console.log('Notifications table exists:', !!notificationsTable);

db.close();
