"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getDatabase = getDatabase;
exports.initializeDatabase = initializeDatabase;
const better_sqlite3_1 = __importDefault(require("better-sqlite3"));
const logger_1 = require("../utils/logger");
const path_1 = __importDefault(require("path"));
let db;
function getDatabase() {
    if (!db) {
        const dbPath = path_1.default.join(process.cwd(), 'data', 'utility_management.db');
        db = new better_sqlite3_1.default(dbPath);
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');
        logger_1.logger.info('Database connected');
    }
    return db;
}
async function initializeDatabase() {
    try {
        const db = getDatabase();
        createUsersTable(db);
        createWaterMetersTable(db);
        createUsageRecordsTable(db);
        createAlertsTable(db);
        createBillsTable(db);
        createPaymentsTable(db);
        createNotificationsTable(db);
        await seedInitialData(db);
        logger_1.logger.info('Database initialized successfully');
    }
    catch (error) {
        logger_1.logger.error('Database initialization failed:', error);
        throw error;
    }
}
function createUsersTable(db) {
    const sql = `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'customer')),
      phone TEXT NOT NULL,
      address TEXT NOT NULL,
      password TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      avatar TEXT
    )
  `;
    db.exec(sql);
    db.exec('CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)');
}
function createWaterMetersTable(db) {
    const sql = `
    CREATE TABLE IF NOT EXISTS water_meters (
      id TEXT PRIMARY KEY,
      serialNumber TEXT UNIQUE NOT NULL,
      userId TEXT NOT NULL,
      location TEXT NOT NULL,
      installDate TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
      lastReading INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `;
    db.exec(sql);
    db.exec('CREATE INDEX IF NOT EXISTS idx_meters_userId ON water_meters(userId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_meters_serial ON water_meters(serialNumber)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_meters_status ON water_meters(status)');
}
function createUsageRecordsTable(db) {
    const sql = `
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
  `;
    db.exec(sql);
    db.exec('CREATE INDEX IF NOT EXISTS idx_usage_meterId ON usage_records(meterId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_usage_userId ON usage_records(userId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_usage_date ON usage_records(date)');
}
function createAlertsTable(db) {
    const sql = `
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      meterId TEXT NOT NULL,
      userId TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('leak', 'overconsumption', 'maintenance')),
      message TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'resolved')),
      createdAt TEXT NOT NULL,
      resolvedAt TEXT,
      FOREIGN KEY (meterId) REFERENCES water_meters(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `;
    db.exec(sql);
    db.exec('CREATE INDEX IF NOT EXISTS idx_alerts_userId ON alerts(userId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_alerts_meterId ON alerts(meterId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_alerts_type ON alerts(type)');
}
function createBillsTable(db) {
    const sql = `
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
  `;
    db.exec(sql);
    db.exec('CREATE INDEX IF NOT EXISTS idx_bills_userId ON bills(userId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_bills_status ON bills(status)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_bills_period ON bills(periodStart, periodEnd)');
}
function createPaymentsTable(db) {
    const sql = `
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      billId TEXT NOT NULL,
      userId TEXT NOT NULL,
      amount INTEGER NOT NULL,
      method TEXT NOT NULL CHECK (method IN ('mpesa', 'card', 'bank')),
      reference TEXT NOT NULL,
      date TEXT NOT NULL,
      FOREIGN KEY (billId) REFERENCES bills(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `;
    db.exec(sql);
    db.exec('CREATE INDEX IF NOT EXISTS idx_payments_billId ON payments(billId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_payments_userId ON payments(userId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(date)');
}
function createNotificationsTable(db) {
    const sql = `
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('info', 'warning', 'success', 'error')),
      read INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `;
    db.exec(sql);
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_userId ON notifications(userId)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type)');
}
async function seedInitialData(db) {
    const bcrypt = await Promise.resolve().then(() => __importStar(require('bcrypt')));
    const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();
    if (userCount.count > 0) {
        logger_1.logger.info('Database already seeded');
        return;
    }
    const users = [
        { id: 'u1', name: 'Samuel Odhiambo', email: 'admin@aquaflow.com', role: 'admin', phone: '+254711000001', address: 'Nairobi CBD', password: 'admin123' },
        { id: 'u2', name: 'Grace Wanjiku', email: 'manager@aquaflow.com', role: 'manager', phone: '+254711000002', address: 'Westlands, Nairobi', password: 'manager123' },
        { id: 'u3', name: 'Peter Kamau', email: 'customer@aquaflow.com', role: 'customer', phone: '+254711000003', address: 'Kilimani, Nairobi', password: 'customer123' },
        { id: 'u4', name: 'Alice Muthoni', email: 'alice@email.com', role: 'customer', phone: '+254711000004', address: 'Karen, Nairobi', password: 'password123' },
        { id: 'u5', name: 'James Otieno', email: 'james@email.com', role: 'customer', phone: '+254711000005', address: 'Lavington, Nairobi', password: 'password123' },
        { id: 'u6', name: 'Faith Nyambura', email: 'faith@email.com', role: 'manager', phone: '+254711000006', address: 'Parklands, Nairobi', password: 'password123' }
    ];
    const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, role, phone, address, password, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
    for (const user of users) {
        const hashedPassword = await bcrypt.hash(user.password, 10);
        insertUser.run(user.id, user.name, user.email, user.role, user.phone, user.address, hashedPassword, new Date().toISOString());
    }
    const meters = [
        { id: 'm1', serialNumber: 'WM-2024-0001', userId: 'u3', location: 'Kilimani Apt 4B', installDate: '2024-03-10', status: 'active', lastReading: 14523 },
        { id: 'm2', serialNumber: 'WM-2024-0002', userId: 'u4', location: 'Karen Estate 12', installDate: '2024-03-25', status: 'active', lastReading: 8912 },
        { id: 'm3', serialNumber: 'WM-2024-0003', userId: 'u5', location: 'Lavington Rd 7A', installDate: '2024-04-05', status: 'active', lastReading: 22341 },
        { id: 'm4', serialNumber: 'WM-2024-0004', userId: 'u3', location: 'Kilimani Office', installDate: '2024-05-01', status: 'inactive', lastReading: 3200 }
    ];
    const insertMeter = db.prepare(`
    INSERT INTO water_meters (id, serialNumber, userId, location, installDate, status, lastReading)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
    for (const meter of meters) {
        insertMeter.run(meter.id, meter.serialNumber, meter.userId, meter.location, meter.installDate, meter.status, meter.lastReading);
    }
    logger_1.logger.info('Database seeded with initial data');
}
//# sourceMappingURL=init.js.map