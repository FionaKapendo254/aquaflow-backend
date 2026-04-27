const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('Current users in database:');
const users = db.prepare('SELECT id, name, email, password, role FROM users').all();
users.forEach(user => {
  console.log(`ID: ${user.id}, Name: ${user.name}, Email: ${user.email}, Password: ${user.password}, Role: ${user.role}`);
});

db.close();
