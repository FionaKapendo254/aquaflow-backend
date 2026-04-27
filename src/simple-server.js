const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const path = require('path');
const notificationService = require('./services/notificationService');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

// Database setup
const dbPath = path.join(__dirname, '..', 'database.sqlite');
const db = new Database(dbPath);

// Security middleware
app.use(helmet());
app.use(cors({
  origin: [
    'http://localhost:8080',
    'http://localhost:8081',
    'http://localhost:5173',
    'http://127.0.0.1:8080',
    'http://127.0.0.1:8081',
    'http://127.0.0.1:5173'
  ],
  credentials: true
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  message: 'Too many requests from this IP, please try again later.'
});
app.use('/api/', limiter);

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  console.log(`${req.method} ${req.path}`, {
    ip: req.ip,
    userAgent: req.get('User-Agent')
  });
  next();
});

// Initialize database
function initializeDatabase() {
  // Create tables
  db.exec(`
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
  `);

  db.exec(`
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
  `);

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

  db.exec(`
    CREATE TABLE IF NOT EXISTS monthly_usage (
      id TEXT PRIMARY KEY,
      meterId TEXT NOT NULL,
      userId TEXT NOT NULL,
      month TEXT NOT NULL, -- Format: '2024-04'
      year INTEGER NOT NULL,
      monthNumber INTEGER NOT NULL, -- 1-12
      totalVolume INTEGER NOT NULL,
      averageFlowRate REAL NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (meterId) REFERENCES water_meters(id) ON DELETE CASCADE,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(meterId, month)
    )
  `);

  db.exec(`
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
  `);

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

  db.exec(`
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
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL,
      read INTEGER NOT NULL DEFAULT 0,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS billing_rates (
      id TEXT PRIMARY KEY,
      ratePer1000L REAL NOT NULL,
      description TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    )
  `);

  // Seed initial data if empty
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get();
  if (userCount.count === 0) {
    // Create demo users
    const users = [
      { id: 'u1', name: 'Samuel Odhiambo', email: 'admin@aquaflow.com', role: 'admin', phone: '+254711000001', address: 'Nairobi CBD', password: 'admin123' },
      { id: 'u2', name: 'Grace Wanjiku', email: 'manager@aquaflow.com', role: 'manager', phone: '+254711000002', address: 'Westlands, Nairobi', password: 'manager123' },
      { id: 'u3', name: 'Peter Kamau', email: 'customer@aquaflow.com', role: 'customer', phone: '+254711000003', address: 'Kilimani, Nairobi', password: 'customer123' }
    ];

    users.forEach(user => {
      const hashedPassword = bcrypt.hashSync(user.password, 10);
      db.prepare(`
        INSERT INTO users (id, name, email, role, phone, address, password, createdAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(user.id, user.name, user.email, user.role, user.phone, user.address, hashedPassword, new Date().toISOString());
    });

    // Create default billing rate
    db.prepare(`
      INSERT INTO billing_rates (id, ratePer1000L, description, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?)
    `).run('rate1', 50, 'Standard water billing rate per 1000 liters', new Date().toISOString(), new Date().toISOString());

    console.log('🗄️ Database initialized with demo data');
  }
}

// Middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ success: false, error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) {
      return res.status(403).json({ success: false, error: 'Invalid or expired token' });
    }
    req.user = decoded;
    next();
  });
}

function generateToken(user) {
  return jwt.sign(user, JWT_SECRET, { expiresIn: '24h' });
}

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Auth routes
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Email and password are required'
      });
    }

    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, password, createdAt
      FROM users WHERE email = ?
    `).get(email);

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      });
    }

    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      });
    }

    const { password: _, ...userWithoutPassword } = user;
    const token = generateToken(userWithoutPassword);

    // Send login notification
    notificationService.onUserLogin(userWithoutPassword);

    res.json({
      success: true,
      data: {
        user: userWithoutPassword,
        token
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      error: 'Login failed'
    });
  }
});

// Customer sign-up endpoint
app.post('/api/auth/signup', async (req, res) => {
  try {
    const { name, email, password, phone, address } = req.body;

    if (!name || !email || !password || !phone || !address) {
      return res.status(400).json({
        success: false,
        error: 'All fields are required'
      });
    }

    // Check if user already exists
    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingUser) {
      return res.status(400).json({
        success: false,
        error: 'Email already registered'
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Generate user ID
    const userId = `u${Date.now()}${Math.random().toString(36).substr(2, 5)}`;

    // Insert customer (role is always 'customer' for sign-ups)
    db.prepare(`
      INSERT INTO users (id, name, email, role, phone, address, password, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      name,
      email,
      'customer', // Always customer role for sign-ups
      phone,
      address,
      hashedPassword,
      new Date().toISOString()
    );

    // Get created user (without password)
    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt
      FROM users WHERE id = ?
    `).get(userId);

    console.log(`Customer signed up: ${email}`);

    // Send notification to admins about new customer registration
    notificationService.createNotification(
      'New Customer Registration',
      `${name} has registered as a new customer. Email: ${email}`,
      'info',
      null,
      'admin',
      { userId, userEmail: email, customerName: name, signupTime: new Date().toISOString() }
    );

    res.status(201).json({
      success: true,
      data: user
    });
  } catch (error) {
    console.error('Sign-up error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create account'
    });
  }
});

app.get('/api/auth/me', authenticateToken, (req, res) => {
  res.json({
    success: true,
    data: req.user
  });
});

// Create user (admin/manager only)
app.post('/api/users', authenticateToken, async (req, res) => {
  try {
    const { name, email, password, role, phone, address } = req.body;

    // Debug logging
    console.log('🔍 Create User Request:', {
      body: req.body,
      user: req.user,
      hasName: !!name,
      hasEmail: !!email,
      hasPassword: !!password,
      hasRole: !!role,
      hasPhone: !!phone,
      hasAddress: !!address
    });

    // Validation
    if (!name || !email || !password || !role || !phone || !address) {
      console.log('❌ Validation failed - missing fields');
      return res.status(400).json({
        success: false,
        error: 'All fields are required'
      });
    }

    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Managers can only create customers
    if (req.user.role === 'manager' && role !== 'customer') {
      return res.status(403).json({
        success: false,
        error: 'Managers can only create customer accounts'
      });
    }

    if (!['admin', 'manager', 'customer'].includes(role)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid role'
      });
    }

    // Check if user already exists
    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingUser) {
      return res.status(400).json({
        success: false,
        error: 'User with this email already exists'
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Generate user ID
    const userId = `u${Date.now()}`;

    // Insert user
    db.prepare(`
      INSERT INTO users (id, name, email, role, phone, address, password, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      name,
      email,
      role,
      phone,
      address,
      hashedPassword,
      new Date().toISOString()
    );

    // Get created user (without password)
    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt
      FROM users WHERE id = ?
    `).get(userId);

    console.log(`User created: ${email} by ${req.user.email}`);

    // Send notification to admin users about new user creation
    notificationService.onUserCreated(user, req.user.id);

    res.status(201).json({
      success: true,
      data: user
    });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create user'
    });
  }
});

// Users routes
app.get('/api/users', authenticateToken, (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;

    let whereClause = '';
    let params = [];

    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      whereClause = 'WHERE id = ?';
      params = [req.user.id];
    }

    const query = `
      SELECT id, name, email, role, phone, address, createdAt
      FROM users 
      ${whereClause}
      ORDER BY createdAt DESC
      LIMIT ? OFFSET ?
    `;

    const users = db.prepare(query).all(...params, limit, offset);

    res.json({
      success: true,
      data: users,
      pagination: {
        page,
        limit,
        total: users.length,
        pages: Math.ceil(users.length / limit)
      }
    });
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch users'
    });
  }
});

// Update user (admin only)
app.put('/api/users/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, role, phone, address } = req.body;

    // Check permissions - only admin can update users
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin can update users.'
      });
    }

    // Check if user exists
    const existingUser = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    if (!existingUser) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    // Check if email is being changed and if it's already taken
    if (email) {
      const emailCheck = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, id);
      if (emailCheck) {
        return res.status(400).json({
          success: false,
          error: 'Email already exists'
        });
      }
    }

    // Validate role if provided
    if (role && !['admin', 'manager', 'customer'].includes(role)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid role'
      });
    }

    // Prevent user from changing their own role to something lower
    if (id === req.user.id && role && role !== 'admin') {
      return res.status(400).json({
        success: false,
        error: 'You cannot change your own role'
      });
    }

    // Build update query dynamically
    const updateFields = [];
    const updateValues = [];

    if (name !== undefined) {
      updateFields.push('name = ?');
      updateValues.push(name);
    }
    if (email !== undefined) {
      updateFields.push('email = ?');
      updateValues.push(email);
    }
    if (role !== undefined) {
      updateFields.push('role = ?');
      updateValues.push(role);
    }
    if (phone !== undefined) {
      updateFields.push('phone = ?');
      updateValues.push(phone);
    }
    if (address !== undefined) {
      updateFields.push('address = ?');
      updateValues.push(address);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No fields to update'
      });
    }

    // Add id to update values
    updateValues.push(id);

    // Update user
    db.prepare(`
      UPDATE users SET ${updateFields.join(', ')}
      WHERE id = ?
    `).run(...updateValues);

    // Get updated user
    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt
      FROM users WHERE id = ?
    `).get(id);

    console.log(`User updated: ${email || id} by ${req.user.email}`);

    res.json({
      success: true,
      data: user
    });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update user'
    });
  }
});

// Delete user (admin only)
app.delete('/api/users/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;

    // Check permissions - only admin can delete users
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin can delete users.'
      });
    }

    // Prevent user from deleting themselves
    if (id === req.user.id) {
      return res.status(400).json({
        success: false,
        error: 'You cannot delete your own account'
      });
    }

    // Check if user exists
    const existingUser = db.prepare('SELECT id, email FROM users WHERE id = ?').get(id);
    if (!existingUser) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    // Check for related data (meters, bills, etc.)
    const metersCount = db.prepare('SELECT COUNT(*) as count FROM water_meters WHERE userId = ?').get(id).count;
    const billsCount = db.prepare('SELECT COUNT(*) as count FROM bills WHERE userId = ?').get(id).count;

    if (metersCount > 0 || billsCount > 0) {
      return res.status(400).json({
        success: false,
        error: 'Cannot delete user with associated meters or bills. Please delete related data first.'
      });
    }

    // Delete user
    db.prepare('DELETE FROM users WHERE id = ?').run(id);

    console.log(`User deleted: ${existingUser.email} by ${req.user.email}`);

    res.json({
      success: true,
      message: 'User deleted successfully'
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete user'
    });
  }
});

// Get user by ID
app.get('/api/users/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;

    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt
      FROM users WHERE id = ?
    `).get(id);

    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    res.json({
      success: true,
      data: user
    });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get user'
    });
  }
});

// Meters routes
app.get('/api/meters', authenticateToken, (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;

    let whereClause = '';
    let params = [];

    if (req.user.role === 'customer') {
      whereClause = 'WHERE userId = ?';
      params = [req.user.id];
    }

    const query = `
      SELECT m.id, m.serialNumber as meterNumber, m.userId, m.location, m.installDate as installationDate, 
             m.status, m.lastReading, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      ${whereClause}
      ORDER BY m.id DESC
      LIMIT ? OFFSET ?
    `;

    const meters = db.prepare(query).all(...params, limit, offset);

    res.json({
      success: true,
      data: meters,
      pagination: {
        page,
        limit,
        total: meters.length,
        pages: Math.ceil(meters.length / limit)
      }
    });
  } catch (error) {
    console.error('Get meters error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch meters'
    });
  }
});

// Create meter (admin/manager only)
app.post('/api/meters', authenticateToken, (req, res) => {
  try {
    const { userId, meterNumber, location, installationDate, status } = req.body;

    // Check permissions - admin or manager only
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin or manager can create meters.'
      });
    }

    // Validation
    if (!userId || !meterNumber || !location) {
      return res.status(400).json({
        success: false,
        error: 'User ID, meter number, and location are required'
      });
    }

    // Validate status
    const validStatuses = ['active', 'inactive'];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid status. Must be: active or inactive'
      });
    }

    // Check if user exists
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(400).json({
        success: false,
        error: 'User not found'
      });
    }

    // Check if meter number already exists
    const existingMeter = db.prepare('SELECT id FROM water_meters WHERE serialNumber = ?').get(meterNumber);
    if (existingMeter) {
      return res.status(400).json({
        success: false,
        error: 'Meter number already exists'
      });
    }

    // Generate meter ID
    const meterId = `m${Date.now()}`;

    // Insert meter using correct column names
    db.prepare(`
      INSERT INTO water_meters (id, serialNumber, userId, location, installDate, status, lastReading)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      meterId,
      meterNumber,
      userId,
      location,
      installationDate || new Date().toISOString().split('T')[0],
      status || 'active',
      0
    );

    // Get created meter
    const meter = db.prepare(`
      SELECT id, serialNumber as meterNumber, userId, location, installDate as installationDate, status, lastReading
      FROM water_meters WHERE id = ?
    `).get(meterId);

    console.log(`Meter created: ${meterNumber} by ${req.user.email}`);

    // Send notifications for meter installation
    const customer = { id: userId, name: db.prepare('SELECT name FROM users WHERE id = ?').get(userId)?.name };
    if (customer) {
      notificationService.onMeterCreated(meter, customer, req.user.id);
    }

    res.status(201).json({
      success: true,
      data: meter
    });
  } catch (error) {
    console.error('Create meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create meter'
    });
  }
});

// Update meter (admin/manager only)
app.put('/api/meters/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const { userId, meterNumber, location, installationDate, status } = req.body;

    // Check permissions - admin or manager only
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin or manager can update meters.'
      });
    }

    // Check if meter exists
    const existingMeter = db.prepare('SELECT id FROM water_meters WHERE id = ?').get(id);
    if (!existingMeter) {
      return res.status(404).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Validate status if provided
    if (status) {
      const validStatuses = ['active', 'inactive', 'maintenance', 'error'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          error: 'Invalid status. Must be: active, inactive, maintenance, or error'
        });
      }
    }

    // Check if user exists if userId is being changed
    if (userId) {
      const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
      if (!user) {
        return res.status(400).json({
          success: false,
          error: 'User not found'
        });
      }
    }

    // Check if meter number is being changed and if it's already taken
    if (meterNumber) {
      const meterCheck = db.prepare('SELECT id FROM water_meters WHERE meterNumber = ? AND id != ?').get(meterNumber, id);
      if (meterCheck) {
        return res.status(400).json({
          success: false,
          error: 'Meter number already exists'
        });
      }
    }

    // Build update query dynamically
    const updateFields = [];
    const updateValues = [];

    if (userId !== undefined) {
      updateFields.push('userId = ?');
      updateValues.push(userId);
    }
    if (meterNumber !== undefined) {
      updateFields.push('meterNumber = ?');
      updateValues.push(meterNumber);
    }
    if (location !== undefined) {
      updateFields.push('location = ?');
      updateValues.push(location);
    }
    if (installationDate !== undefined) {
      updateFields.push('installationDate = ?');
      updateValues.push(installationDate);
    }
    if (status !== undefined) {
      updateFields.push('status = ?');
      updateValues.push(status);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No fields to update'
      });
    }

    // Add id to update values
    updateValues.push(id);

    // Update meter
    db.prepare(`
      UPDATE water_meters SET ${updateFields.join(', ')}
      WHERE id = ?
    `).run(...updateValues);

    // Get updated meter
    const meter = db.prepare(`
      SELECT id, userId, meterNumber, location, installationDate, status, createdAt
      FROM water_meters WHERE id = ?
    `).get(id);

    console.log(`Meter updated: ${meterNumber || id} by ${req.user.email}`);

    res.json({
      success: true,
      data: meter
    });
  } catch (error) {
    console.error('Update meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update meter'
    });
  }
});

// Delete meter (admin only)
app.delete('/api/meters/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;

    // Check permissions - admin only
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin can delete meters.'
      });
    }

    // Check if meter exists
    const existingMeter = db.prepare('SELECT id, serialNumber FROM water_meters WHERE id = ?').get(id);
    if (!existingMeter) {
      return res.status(404).json({
        success: false,
        error: 'Meter not found'
      });
    }

    console.log(`Meter deleted: ${existingMeter.serialNumber} by ${req.user.email}`);

    const dailyUsageCount = db.prepare('SELECT COUNT(*) as count FROM usage_records WHERE meterId = ?').get(id).count;
    const monthlyUsageCount = db.prepare('SELECT COUNT(*) as count FROM monthly_usage WHERE meterId = ?').get(id).count;

    if (dailyUsageCount > 0 || monthlyUsageCount > 0) {
      return res.status(400).json({
        success: false,
        error: 'Cannot delete meter with associated usage records. Please delete related usage data first.'
      });
    }

    // Delete meter
    db.prepare('DELETE FROM water_meters WHERE id = ?').run(id);

    console.log(`Meter deleted: ${existingMeter.meterNumber} by ${req.user.email}`);

    res.json({
      success: true,
      message: 'Meter deleted successfully'
    });
  } catch (error) {
    console.error('Delete meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete meter'
    });
  }
});

// Get meter by ID
app.get('/api/meters/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;

    const meter = db.prepare(`
      SELECT id, serialNumber as meterNumber, userId, location, installDate as installationDate, 
             status, lastReading
      FROM water_meters WHERE id = ?
    `).get(id);

    if (!meter) {
      return res.status(404).json({
        success: false,
        error: 'Meter not found'
      });
    }

    res.json({
      success: true,
      data: meter
    });
  } catch (error) {
    console.error('Get meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get meter'
    });
  }
});

// Usage routes
app.get('/api/usage', authenticateToken, (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;

    let whereClause = '';
    let params = [];

    if (req.user.role === 'customer') {
      whereClause = 'WHERE ur.userId = ?';
      params = [req.user.id];
    }

    const query = `
      SELECT ur.*, m.serialNumber, u.name as userName
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      ${whereClause}
      ORDER BY ur.date DESC
      LIMIT ? OFFSET ?
    `;

    const records = db.prepare(query).all(...params, limit, offset);

    res.json({
      success: true,
      data: records,
      pagination: {
        page,
        limit,
        total: records.length,
        pages: Math.ceil(records.length / limit)
      }
    });
  } catch (error) {
    console.error('Get usage error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch usage records'
    });
  }
});

// Create usage record (admin/manager/employee)
app.post('/api/usage', authenticateToken, (req, res) => {
  try {
    const { meterId, dateFrom, dateTo, volume, flowRate } = req.body;

    // Check permissions - admin, manager, or employee only
    if (!['admin', 'manager', 'employee'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin, manager, or employee can create usage records.'
      });
    }

    // Validation
    if (!meterId || !dateFrom || !dateTo || volume === undefined || flowRate === undefined) {
      return res.status(400).json({
        success: false,
        error: 'Meter ID, date from, date to, volume, and flow rate are required'
      });
    }

    // Validate date range
    if (new Date(dateFrom) > new Date(dateTo)) {
      return res.status(400).json({
        success: false,
        error: 'From date cannot be after to date'
      });
    }

    // Validate numbers
    if (isNaN(volume) || volume < 0) {
      return res.status(400).json({
        success: false,
        error: 'Volume must be a positive number'
      });
    }

    if (isNaN(flowRate) || flowRate < 0) {
      return res.status(400).json({
        success: false,
        error: 'Flow rate must be a positive number'
      });
    }

    // Check if meter exists
    const meter = db.prepare('SELECT id, userId FROM water_meters WHERE id = ?').get(meterId);
    if (!meter) {
      return res.status(400).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Check for existing records in the date range
    const existingRecord = db.prepare(`
      SELECT id FROM usage_records 
      WHERE meterId = ? AND date >= ? AND date <= ?
    `).get(meterId, dateFrom, dateTo);
    
    if (existingRecord) {
      return res.status(400).json({
        success: false,
        error: 'Usage record already exists for this meter in the selected date range'
      });
    }

    // Generate usage records for each day in the range
    const startDate = new Date(dateFrom);
    const endDate = new Date(dateTo);
    const createdRecords = [];
    
    for (let currentDate = new Date(startDate); currentDate <= endDate; currentDate.setDate(currentDate.getDate() + 1)) {
      const dateStr = currentDate.toISOString().split('T')[0];
      const usageId = `u${Date.now()}${Math.random().toString(36).substr(2, 5)}`;
      
      // Insert usage record for each day
      db.prepare(`
        INSERT INTO usage_records (id, meterId, userId, date, volume, flowRate)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        usageId,
        meterId,
        meter.userId,
        dateStr,
        volume,
        flowRate
      );
      
      createdRecords.push({
        id: usageId,
        meterId,
        userId: meter.userId,
        date: dateStr,
        volume,
        flowRate
      });
    }

    console.log(`Usage records created: ${createdRecords.length} records for meter ${meterId} from ${dateFrom} to ${dateTo} by ${req.user.email}`);

    // Send notification for usage recording
    const customer = { id: meter.userId, name: db.prepare('SELECT name FROM users WHERE id = ?').get(meter.userId)?.name };
    if (customer && createdRecords.length > 0) {
      const lastRecord = createdRecords[createdRecords.length - 1];
      notificationService.onUsageRecorded(lastRecord, customer);
    }

    res.status(201).json({
      success: true,
      data: createdRecords,
      message: `Successfully created ${createdRecords.length} usage records`
    });
  } catch (error) {
    console.error('Create usage error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create usage record'
    });
  }
});

// Get monthly usage records
app.get('/api/monthly-usage', authenticateToken, (req, res) => {
  try {
    const { page = 1, limit = 10, meterId, userId } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let whereClause = '';
    let params = [];

    // Role-based filtering
    if (req.user.role === 'customer') {
      whereClause = 'WHERE mu.userId = ?';
      params = [req.user.id];
    } else if (meterId || userId) {
      const conditions = [];
      if (meterId) {
        conditions.push('mu.meterId = ?');
        params.push(meterId);
      }
      if (userId) {
        conditions.push('mu.userId = ?');
        params.push(userId);
      }
      whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    }

    const monthlyUsage = db.prepare(`
      SELECT mu.*, m.serialNumber as meterNumber, m.location, u.name as userName, u.email as userEmail
      FROM monthly_usage mu
      JOIN water_meters m ON mu.meterId = m.id
      JOIN users u ON mu.userId = u.id
      ${whereClause}
      ORDER BY mu.year DESC, mu.monthNumber DESC
      LIMIT ? OFFSET ?
    `).all(...params, parseInt(limit), offset);

    const total = db.prepare(`
      SELECT COUNT(*) as count
      FROM monthly_usage mu
      ${whereClause.replace('mu.', '')}
    `).get(...params);

    res.json({
      success: true,
      data: monthlyUsage,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: total.count,
        pages: Math.ceil(total.count / parseInt(limit))
      }
    });
  } catch (error) {
    console.error('Get monthly usage error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch monthly usage records'
    });
  }
});

// Create monthly usage record (admin/manager/employee)
app.post('/api/monthly-usage', authenticateToken, (req, res) => {
  try {
    const { meterId, month, year, monthNumber, totalVolume, averageFlowRate } = req.body;

    // Check permissions - admin, manager, or employee only
    if (!['admin', 'manager', 'employee'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin, manager, or employee can create monthly usage records.'
      });
    }

    // Validation
    if (!meterId || !month || !year || !monthNumber || totalVolume === undefined || averageFlowRate === undefined) {
      return res.status(400).json({
        success: false,
        error: 'Meter ID, month, year, month number, total volume, and average flow rate are required'
      });
    }

    // Validate month number
    if (monthNumber < 1 || monthNumber > 12) {
      return res.status(400).json({
        success: false,
        error: 'Month number must be between 1 and 12'
      });
    }

    // Validate numbers
    if (isNaN(totalVolume) || totalVolume < 0) {
      return res.status(400).json({
        success: false,
        error: 'Total volume must be a positive number'
      });
    }

    if (isNaN(averageFlowRate) || averageFlowRate < 0) {
      return res.status(400).json({
        success: false,
        error: 'Average flow rate must be a positive number'
      });
    }

    // Check if meter exists
    const meter = db.prepare('SELECT id, userId FROM water_meters WHERE id = ?').get(meterId);
    if (!meter) {
      return res.status(400).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Check for existing record for same meter and month
    const existingRecord = db.prepare('SELECT id FROM monthly_usage WHERE meterId = ? AND month = ?').get(meterId, month);
    if (existingRecord) {
      return res.status(400).json({
        success: false,
        error: 'Monthly usage record already exists for this meter and month'
      });
    }

    // Generate monthly usage record ID
    const usageId = `mu${Date.now()}`;

    // Insert monthly usage record
    db.prepare(`
      INSERT INTO monthly_usage (id, meterId, userId, month, year, monthNumber, totalVolume, averageFlowRate, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      usageId,
      meterId,
      meter.userId,
      month,
      year,
      monthNumber,
      totalVolume,
      averageFlowRate,
      new Date().toISOString()
    );

    // Get created record
    const record = db.prepare(`
      SELECT mu.*, m.serialNumber as meterNumber, m.location, u.name as userName, u.email as userEmail
      FROM monthly_usage mu
      JOIN water_meters m ON mu.meterId = m.id
      JOIN users u ON mu.userId = u.id
      WHERE mu.id = ?
    `).get(usageId);

    console.log(`Monthly usage record created: ${meterId} for ${month} by ${req.user.email}`);

    res.status(201).json({
      success: true,
      data: record
    });
  } catch (error) {
    console.error('Create monthly usage error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create monthly usage record'
    });
  }
});

// Update monthly usage record (admin/manager/employee)
app.put('/api/monthly-usage/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const { month, year, monthNumber, totalVolume, averageFlowRate } = req.body;

    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager' && req.user.role !== 'employee') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin, manager, or employee can update usage records.'
      });
    }

    // Check if monthly usage record exists
    const existingRecord = db.prepare('SELECT id FROM monthly_usage WHERE id = ?').get(id);
    if (!existingRecord) {
      return res.status(404).json({
        success: false,
        error: 'Monthly usage record not found'
      });
    }

    // Validate required fields
    if (!month || !year || !monthNumber || totalVolume === undefined || averageFlowRate === undefined) {
      return res.status(400).json({
        success: false,
        error: 'Month, year, monthNumber, totalVolume, and averageFlowRate are required'
      });
    }

    // Validate month number
    if (monthNumber < 1 || monthNumber > 12) {
      return res.status(400).json({
        success: false,
        error: 'Month number must be between 1 and 12'
      });
    }

    // Validate volume and flow rate
    if (totalVolume < 0 || averageFlowRate < 0) {
      return res.status(400).json({
        success: false,
        error: 'Volume and flow rate must be non-negative'
      });
    }

    // Check for duplicate record (excluding current record)
    const currentRecord = db.prepare('SELECT meterId, userId FROM monthly_usage WHERE id = ?').get(id);
    const duplicateCheck = db.prepare('SELECT id FROM monthly_usage WHERE meterId = ? AND month = ? AND id != ?').get(currentRecord.meterId, month, id);
    
    if (duplicateCheck) {
      return res.status(400).json({
        success: false,
        error: 'Monthly usage record already exists for this meter and month'
      });
    }

    // Update monthly usage record
    db.prepare(`
      UPDATE monthly_usage 
      SET month = ?, year = ?, monthNumber = ?, totalVolume = ?, averageFlowRate = ?
      WHERE id = ?
    `).run(month, year, monthNumber, totalVolume, averageFlowRate, id);

    // Get updated record
    const record = db.prepare(`
      SELECT mu.*, m.serialNumber as meterNumber, m.location, u.name as userName, u.email as userEmail
      FROM monthly_usage mu
      JOIN water_meters m ON mu.meterId = m.id
      JOIN users u ON mu.userId = u.id
      WHERE mu.id = ?
    `).get(id);

    console.log(`Monthly usage record updated: ${id} by ${req.user.email}`);

    res.json({
      success: true,
      data: record
    });
  } catch (error) {
    console.error('Update monthly usage error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update monthly usage record'
    });
  }
});

// Update usage record (admin/manager only)
app.put('/api/usage/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const { date, volume, flowRate } = req.body;

    // Check permissions - admin or manager only
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin or manager can update usage records.'
      });
    }

    // Check if usage record exists
    const existingRecord = db.prepare('SELECT id, meterId FROM usage_records WHERE id = ?').get(id);
    if (!existingRecord) {
      return res.status(404).json({
        success: false,
        error: 'Usage record not found'
      });
    }

    // Build update query dynamically
    const updateFields = [];
    const updateValues = [];

    if (date !== undefined) {
      // Check for duplicate record if date is being changed
      const duplicateCheck = db.prepare('SELECT id FROM usage_records WHERE meterId = ? AND date = ? AND id != ?')
        .get(existingRecord.meterId, date, id);
      if (duplicateCheck) {
        return res.status(400).json({
          success: false,
          error: 'Usage record already exists for this meter on this date'
        });
      }
      updateFields.push('date = ?');
      updateValues.push(date);
    }
    
    if (volume !== undefined) {
      if (isNaN(volume) || volume < 0) {
        return res.status(400).json({
          success: false,
          error: 'Volume must be a positive number'
        });
      }
      updateFields.push('volume = ?');
      updateValues.push(volume);
    }
    
    if (flowRate !== undefined) {
      if (isNaN(flowRate) || flowRate < 0) {
        return res.status(400).json({
          success: false,
          error: 'Flow rate must be a positive number'
        });
      }
      updateFields.push('flowRate = ?');
      updateValues.push(flowRate);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No fields to update'
      });
    }

    // Add id to update values
    updateValues.push(id);

    // Update usage record
    db.prepare(`
      UPDATE usage_records SET ${updateFields.join(', ')}
      WHERE id = ?
    `).run(...updateValues);

    // Get updated record
    const record = db.prepare(`
      SELECT ur.*, m.serialNumber, u.name as userName
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      WHERE ur.id = ?
    `).get(id);

    console.log(`Usage record updated: ${id} by ${req.user.email}`);

    res.json({
      success: true,
      data: record
    });
  } catch (error) {
    console.error('Update usage error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update usage record'
    });
  }
});

// Delete usage record (admin only)
app.delete('/api/usage/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;

    // Check permissions - admin only
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin can delete usage records.'
      });
    }

    // Check if usage record exists
    const existingRecord = db.prepare('SELECT id FROM usage_records WHERE id = ?').get(id);
    if (!existingRecord) {
      return res.status(404).json({
        success: false,
        error: 'Usage record not found'
      });
    }

    // Delete usage record
    db.prepare('DELETE FROM usage_records WHERE id = ?').run(id);

    console.log(`Usage record deleted: ${id} by ${req.user.email}`);

    res.json({
      success: true,
      message: 'Usage record deleted successfully'
    });
  } catch (error) {
    console.error('Delete usage error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete usage record'
    });
  }
});

// Usage statistics endpoint
app.get('/api/usage/stats', authenticateToken, (req, res) => {
  try {
    const { meterId, userId, period } = req.query;
    
    let whereClause = '';
    let params = [];
    
    if (req.user.role === 'customer') {
      whereClause = 'WHERE ur.userId = ?';
      params = [req.user.id];
    } else {
      if (meterId && meterId !== 'all') {
        whereClause += whereClause ? ' AND ur.meterId = ?' : 'WHERE ur.meterId = ?';
        params.push(meterId);
      }
      if (userId && userId !== 'all') {
        whereClause += whereClause ? ' AND ur.userId = ?' : 'WHERE ur.userId = ?';
        params.push(userId);
      }
    }

    // Add date filtering for period (monthly usage)
    const now = new Date();
    let dateFilter = '';
    
    if (period === 'week') {
      // For monthly usage, show last 2 months for "week"
      const twoMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      whereClause += whereClause ? ' AND (ur.year > ? OR (ur.year = ? AND ur.monthNumber >= ?))' : 'WHERE (ur.year > ? OR (ur.year = ? AND ur.monthNumber >= ?))';
      params.push(twoMonthsAgo.getFullYear(), twoMonthsAgo.getFullYear(), twoMonthsAgo.getMonth() + 1);
    } else if (period === 'month') {
      // For monthly usage, show last 3 months for "month"
      const threeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 3, 1);
      whereClause += whereClause ? ' AND (ur.year > ? OR (ur.year = ? AND ur.monthNumber >= ?))' : 'WHERE (ur.year > ? OR (ur.year = ? AND ur.monthNumber >= ?))';
      params.push(threeMonthsAgo.getFullYear(), threeMonthsAgo.getFullYear(), threeMonthsAgo.getMonth() + 1);
    } else if (period === 'quarter') {
      // For monthly usage, show last 6 months for "quarter"
      const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 6, 1);
      whereClause += whereClause ? ' AND (ur.year > ? OR (ur.year = ? AND ur.monthNumber >= ?))' : 'WHERE (ur.year > ? OR (ur.year = ? AND ur.monthNumber >= ?))';
      params.push(sixMonthsAgo.getFullYear(), sixMonthsAgo.getFullYear(), sixMonthsAgo.getMonth() + 1);
    }

    const query = `
      SELECT 
        COUNT(*) as totalRecords,
        SUM(totalVolume) as totalVolume,
        AVG(totalVolume) as avgVolume,
        MAX(totalVolume) as maxVolume,
        MIN(totalVolume) as minVolume,
        AVG(averageFlowRate) as avgFlowRate
      FROM monthly_usage ur
      ${whereClause}
    `;

    const stats = db.prepare(query).get(...params);

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Usage stats error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch usage statistics'
    });
  }
});

// Usage data for charts
app.get('/api/usage/chart', authenticateToken, (req, res) => {
  try {
    const { dateFrom, dateTo, meterId, userId } = req.query;
    
    let whereClause = '';
    let params = [];
    
    if (req.user.role === 'customer') {
      whereClause = 'WHERE ur.userId = ?';
      params = [req.user.id];
    }
    
    if (dateFrom) {
      whereClause += whereClause ? ' AND ur.date >= ?' : 'WHERE ur.date >= ?';
      params.push(dateFrom);
    }
    
    if (dateTo) {
      whereClause += whereClause ? ' AND ur.date <= ?' : 'WHERE ur.date <= ?';
      params.push(dateTo);
    }
    
    if (meterId && meterId !== 'all') {
      whereClause += whereClause ? ' AND ur.meterId = ?' : 'WHERE ur.meterId = ?';
      params.push(meterId);
    }
    
    if (userId && userId !== 'all' && req.user.role !== 'customer') {
      whereClause += whereClause ? ' AND ur.userId = ?' : 'WHERE ur.userId = ?';
      params.push(userId);
    }

    const query = `
      SELECT 
        ur.date,
        ur.volume,
        ur.flowRate,
        ur.meterId,
        m.serialNumber,
        u.name as userName
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      ${whereClause}
      ORDER BY ur.date ASC
    `;

    const records = db.prepare(query).all(...params);

    res.json({
      success: true,
      data: records
    });
  } catch (error) {
    console.error('Usage chart error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch usage data for charts'
    });
  }
});

// Bills routes
app.get('/api/bills', authenticateToken, (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const { userId, status } = req.query;

    let whereClause = '';
    let params = [];

    if (req.user.role === 'customer') {
      whereClause = 'WHERE userId = ?';
      params = [req.user.id];
    } else {
      if (userId && userId !== 'all') {
        whereClause += whereClause ? ' AND userId = ?' : 'WHERE userId = ?';
        params.push(userId);
      }
      if (status) {
        whereClause += whereClause ? ' AND status = ?' : 'WHERE status = ?';
        params.push(status);
      }
    }

    const query = `
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      ${whereClause}
      ORDER BY b.createdAt DESC
      LIMIT ? OFFSET ?
    `;

    const bills = db.prepare(query).all(...params, limit, offset);

    res.json({
      success: true,
      data: bills,
      pagination: {
        page,
        limit,
        total: bills.length,
        pages: Math.ceil(bills.length / limit)
      }
    });
  } catch (error) {
    console.error('Get bills error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch bills'
    });
  }
});

// Generate bills (admin/manager only)
app.post('/api/bills/generate', authenticateToken, (req, res) => {
  try {
    const { userId, month, year } = req.query;

    // Debug logging
    console.log('🔍 Bill Generation Request:', {
      user: req.user,
      userId,
      month,
      year,
      hasUserId: !!userId,
      hasMonth: !!month,
      hasYear: !!year
    });

    // Check permissions - admin or manager only
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin or manager can generate bills.'
      });
    }

    // More specific validation
    if (!month || !year) {
      return res.status(400).json({
        success: false,
        error: 'Month and year are required and must be provided as query parameters'
      });
    }

    if (!userId || userId === 'all') {
      return res.status(400).json({
        success: false,
        error: 'User ID is required and cannot be "all"'
      });
    }

    // Set timeout to prevent hanging
    const timeout = setTimeout(() => {
      console.log('⏰ Bill generation timeout - sending response');
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          error: 'Bill generation timeout - please try again'
        });
      }
    }, 30000); // 30 second timeout

    // Get monthly usage data
    let whereClause = 'WHERE mu.year = ?';
    let params = [parseInt(year)];

    if (userId && userId !== 'all') {
      whereClause += ' AND mu.userId = ?';
      params.push(userId);
    }

    // Handle different month formats in the database
    if (month.length === 2) {
      // Format is "02" - need to match both "02" and "2026-02"
      whereClause += ' AND (mu.month = ? OR mu.month = ?)';
      params.push(month, `${year}-${month}`);
    } else {
      // Format is already "2026-02"
      whereClause += ' AND mu.month = ?';
      params.push(month);
    }

    const usageQuery = `
      SELECT 
        mu.userId,
        mu.totalVolume,
        mu.month,
        mu.year,
        mu.monthNumber
      FROM monthly_usage mu
      ${whereClause}
    `;

    const usageData = db.prepare(usageQuery).all(...params);

    if (usageData.length === 0) {
      clearTimeout(timeout);
      return res.status(400).json({
        success: false,
        error: 'No monthly usage data found for selected month and year'
      });
    }

    const generatedBills = [];
    const RATE_PER_1000_LITERS = 50; // KES 50 per 1000 liters

    console.log(`📊 Processing ${usageData.length} usage records for bill generation`);

    for (const usage of usageData) {
      console.log(`🔍 Processing usage for user ${usage.userId}, month ${usage.month}/${usage.year}`);
      
      // Calculate period start and end for the month
      const firstDay = new Date(parseInt(year), usage.monthNumber - 1, 1);
      const lastDay = new Date(parseInt(year), usage.monthNumber, 0); // Last day of month
      const periodStart = firstDay.toISOString().split('T')[0];
      const periodEnd = lastDay.toISOString().split('T')[0];

      console.log(`📅 Period: ${periodStart} to ${periodEnd}`);

      // Check if bill already exists for this period and user
      const existingBill = db.prepare(`
        SELECT id FROM bills 
        WHERE userId = ? AND periodStart = ? AND periodEnd = ?
      `).get(usage.userId, periodStart, periodEnd);

      if (existingBill) {
        console.log(`⚠️ Bill already exists for user ${usage.userId}, skipping`);
        continue; // Skip if bill already exists
      }

      // Calculate amount (rounded to nearest 1000L)
      const billedUnits = Math.ceil(usage.totalVolume / 1000);
      const amount = billedUnits * RATE_PER_1000_LITERS;

      console.log(`💰 Calculated bill: ${billedUnits} units × KES ${RATE_PER_1000_LITERS} = KES ${amount}`);

      // Generate bill ID
      const billId = `b${Date.now()}${Math.random().toString(36).substr(2, 9)}`;

      console.log(`🆔 Creating bill with ID: ${billId}`);

      // Insert bill
      const insertResult = db.prepare(`
        INSERT INTO bills (id, userId, periodStart, periodEnd, consumption, amount, status, createdAt)
          VALUES (?, ?, ?, ?, ?, ?, 'unpaid', ?)
        `).run(
          billId,
          usage.userId,
          periodStart,
          periodEnd,
          usage.totalVolume,
          amount,
          new Date().toISOString()
      );

      console.log(`✅ Bill inserted: ${insertResult.changes} rows affected`);

      // Get created bill
      const bill = db.prepare(`
        SELECT b.*, u.name as userName, u.email as userEmail
        FROM bills b
        JOIN users u ON b.userId = u.id
        WHERE b.id = ?
      `).get(billId);

      if (bill) {
        generatedBills.push(bill);
        console.log(`✅ Bill added to response: ${bill.id} for ${bill.userName}`);
        
        // Send notifications for bill creation
        const customer = { id: usage.userId, name: bill.userName, email: bill.userEmail };
        notificationService.onBillCreated(bill, customer, req.user.id);
      } else {
        console.log(`❌ Failed to retrieve created bill: ${billId}`);
      }
    }

    console.log(`📊 Bill generation complete. Generated ${generatedBills.length} bills`);

    // Clear timeout since we completed successfully
    clearTimeout(timeout);

    res.json({
      success: true,
      data: generatedBills,
      message: `Successfully generated ${generatedBills.length} bills`
    });
  } catch (error) {
    console.error('Generate bills error:', error);
    
    // Clear timeout on error
    clearTimeout(timeout);
    
    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        error: 'Failed to generate bills'
      });
    }
  }
});

// Update bill status (admin/manager only)
app.put('/api/bills/:id/status', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // Check permissions - admin or manager only
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin or manager can update bill status.'
      });
    }

    // Validate status
    if (!['paid', 'unpaid', 'overdue'].includes(status)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid status. Must be: paid, unpaid, or overdue'
      });
    }

    // Check if bill exists
    const existingBill = db.prepare('SELECT id FROM bills WHERE id = ?').get(id);
    if (!existingBill) {
      return res.status(404).json({
        success: false,
        error: 'Bill not found'
      });
    }

    // Update bill status
    db.prepare('UPDATE bills SET status = ? WHERE id = ?').run(status, id);

    // Get updated bill
    const bill = db.prepare(`
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      WHERE b.id = ?
    `).get(id);

    console.log(`Bill status updated: ${id} to ${status} by ${req.user.email}`);

    res.json({
      success: true,
      data: bill
    });
  } catch (error) {
    console.error('Update bill status error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update bill status'
    });
  }
});

// Bills statistics
app.get('/api/bills/stats', authenticateToken, (req, res) => {
  try {
    const { userId, status } = req.query;
    
    let whereClause = '';
    let params = [];
    
    if (req.user.role === 'customer') {
      whereClause = 'WHERE userId = ?';
      params = [req.user.id];
    } else {
      if (userId && userId !== 'all') {
        whereClause += whereClause ? ' AND userId = ?' : 'WHERE userId = ?';
        params.push(userId);
      }
      if (status) {
        whereClause += whereClause ? ' AND status = ?' : 'WHERE status = ?';
        params.push(status);
      }
    }

    const query = `
      SELECT 
        COUNT(*) as totalBills,
        SUM(amount) as totalAmount,
        SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) as paidAmount,
        SUM(CASE WHEN status = 'unpaid' THEN amount ELSE 0 END) as unpaidAmount,
        SUM(CASE WHEN status = 'overdue' THEN amount ELSE 0 END) as overdueAmount,
        COUNT(CASE WHEN status = 'paid' THEN 1 END) as paidCount,
        COUNT(CASE WHEN status = 'unpaid' THEN 1 END) as unpaidCount,
        COUNT(CASE WHEN status = 'overdue' THEN 1 END) as overdueCount
      FROM bills
      ${whereClause}
    `;

    const stats = db.prepare(query).get(...params);

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Bill stats error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch bill statistics'
    });
  }
});

// Payments routes
app.get('/api/payments', authenticateToken, (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const { userId, method } = req.query;

    let whereClause = '';
    let params = [];

    if (req.user.role === 'customer') {
      whereClause = 'WHERE p.userId = ?';
      params = [req.user.id];
    } else {
      if (userId && userId !== 'all') {
        whereClause += whereClause ? ' AND p.userId = ?' : 'WHERE p.userId = ?';
        params.push(userId);
      }
      if (method) {
        whereClause += whereClause ? ' AND p.method = ?' : 'WHERE p.method = ?';
        params.push(method);
      }
    }

    const query = `
      SELECT p.*, u.name as userName, u.email as userEmail,
             b.periodStart, b.periodEnd, b.consumption as billConsumption, b.amount as billAmount
      FROM payments p
      JOIN users u ON p.userId = u.id
      JOIN bills b ON p.billId = b.id
      ${whereClause}
      ORDER BY p.date DESC
      LIMIT ? OFFSET ?
    `;

    const payments = db.prepare(query).all(...params, limit, offset);

    res.json({
      success: true,
      data: payments,
      pagination: {
        page,
        limit,
        total: payments.length,
        pages: Math.ceil(payments.length / limit)
      }
    });
  } catch (error) {
    console.error('Get payments error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch payments'
    });
  }
});

// Create payment
app.post('/api/payments', authenticateToken, (req, res) => {
  try {
    const { billId, amount, method } = req.body;

    // Check permissions - admin, manager, or customer (for own bills)
    if (!['admin', 'manager', 'customer'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Access denied.'
      });
    }

    // Validation - reference is no longer required as it will be auto-generated
    if (!billId || !amount || !method) {
      return res.status(400).json({
        success: false,
        error: 'Bill ID, amount, and method are required'
      });
    }

    // Validate method
    if (!['mpesa', 'card', 'bank'].includes(method)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid payment method. Must be: mpesa, card, or bank'
      });
    }

    // Get bill details
    const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId);
    if (!bill) {
      return res.status(400).json({
        success: false,
        error: 'Bill not found'
      });
    }

    // Check if customer is paying their own bill
    if (req.user.role === 'customer' && bill.userId !== req.user.id) {
      return res.status(403).json({
        success: false,
        error: 'You can only pay your own bills'
      });
    }

    // Check if bill is already paid
    if (bill.status === 'paid') {
      return res.status(400).json({
        success: false,
        error: 'Bill is already paid'
      });
    }

    // Validate amount
    if (amount > bill.amount) {
      return res.status(400).json({
        success: false,
        error: 'Payment amount exceeds bill amount'
      });
    }

    // Generate unique reference number
    const generateReference = () => {
      const timestamp = Date.now();
      const random = Math.random().toString(36).substr(2, 5).toUpperCase();
      const methodPrefix = method.substring(0, 2).toUpperCase();
      return `PAY-${methodPrefix}-${timestamp}-${random}`;
    };

    let reference;
    let attempts = 0;
    const maxAttempts = 10;

    // Ensure reference uniqueness
    do {
      reference = generateReference();
      const existingPayment = db.prepare('SELECT id FROM payments WHERE reference = ?').get(reference);
      if (!existingPayment) break;
      attempts++;
    } while (attempts < maxAttempts);

    if (attempts >= maxAttempts) {
      return res.status(500).json({
        success: false,
        error: 'Failed to generate unique reference number'
      });
    }

    // Generate payment ID
    const paymentId = `p${Date.now()}${Math.random().toString(36).substr(2, 9)}`;

    // Insert payment
    db.prepare(`
      INSERT INTO payments (id, billId, userId, amount, method, reference, date)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      paymentId,
      billId,
      bill.userId,
      amount,
      method,
      reference,
      new Date().toISOString().split('T')[0]
    );

    // Update bill status if fully paid
    const totalPaid = db.prepare('SELECT SUM(amount) as total FROM payments WHERE billId = ?').get(billId).total;
    if (totalPaid >= bill.amount) {
      db.prepare('UPDATE bills SET status = ? WHERE id = ?').run('paid', billId);
    }

    // Get created payment
    const payment = db.prepare(`
      SELECT p.*, u.name as userName, u.email as userEmail,
             b.periodStart, b.periodEnd, b.consumption as billConsumption, b.amount as billAmount, b.status as billStatus
      FROM payments p
      JOIN users u ON p.userId = u.id
      JOIN bills b ON p.billId = b.id
      WHERE p.id = ?
    `).get(paymentId);

    console.log(`Payment created: ${paymentId} by ${req.user.email}`);

    // Send notifications for payment
    const customer = { id: bill.userId, name: payment.userName, email: payment.userEmail };
    notificationService.onPaymentCreated(payment, customer, bill);

    res.status(201).json({
      success: true,
      data: payment
    });
  } catch (error) {
    console.error('Create payment error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create payment'
    });
  }
});

// Delete payment (admin only)
app.delete('/api/payments/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;

    // Check permissions - admin only
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin can delete payments.'
      });
    }

    // Get payment details
    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(id);
    if (!payment) {
      return res.status(404).json({
        success: false,
        error: 'Payment not found'
      });
    }

    // Delete payment
    db.prepare('DELETE FROM payments WHERE id = ?').run(id);

    // Update bill status back to unpaid
    const remainingPayments = db.prepare('SELECT SUM(amount) as total FROM payments WHERE billId = ?').get(payment.billId).total;
    if (remainingPayments === 0) {
      db.prepare('UPDATE bills SET status = ? WHERE id = ?').run('unpaid', payment.billId);
    }

    console.log(`Payment deleted: ${id} by ${req.user.email}`);

    res.json({
      success: true,
      message: 'Payment deleted successfully'
    });
  } catch (error) {
    console.error('Delete payment error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete payment'
    });
  }
});

// Payment statistics
app.get('/api/payments/stats', authenticateToken, (req, res) => {
  try {
    const { userId, period } = req.query;
    
    let whereClause = '';
    let params = [];
    
    if (req.user.role === 'customer') {
      whereClause = 'WHERE p.userId = ?';
      params = [req.user.id];
    } else {
      if (userId && userId !== 'all') {
        whereClause += whereClause ? ' AND p.userId = ?' : 'WHERE p.userId = ?';
        params.push(userId);
      }
    }

    // Add date filtering for period
    if (period === 'week') {
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      whereClause += whereClause ? ' AND p.date >= ?' : 'WHERE p.date >= ?';
      params.push(weekAgo.toISOString().split('T')[0]);
    } else if (period === 'month') {
      const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      whereClause += whereClause ? ' AND p.date >= ?' : 'WHERE p.date >= ?';
      params.push(monthAgo.toISOString().split('T')[0]);
    }

    const query = `
      SELECT 
        COUNT(*) as totalPayments,
        SUM(amount) as totalAmount,
        AVG(amount) as avgAmount,
        MAX(amount) as maxAmount,
        MIN(amount) as minAmount,
        COUNT(CASE WHEN method = 'mpesa' THEN 1 END) as mpesaCount,
        COUNT(CASE WHEN method = 'card' THEN 1 END) as cardCount,
        COUNT(CASE WHEN method = 'bank' THEN 1 END) as bankCount
      FROM payments p
      ${whereClause}
    `;

    const stats = db.prepare(query).get(...params);

    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Payment stats error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch payment statistics'
    });
  }
});

// Schedule automatic bill generation (admin/manager only)
app.post('/api/bills/schedule', authenticateToken, (req, res) => {
  try {
    const { dayOfMonth, autoGenerate } = req.body;

    // Check permissions - admin or manager only
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin or manager can schedule bills.'
      });
    }

    // Validate day of month (1-28)
    if (dayOfMonth < 1 || dayOfMonth > 28) {
      return res.status(400).json({
        success: false,
        error: 'Day of month must be between 1 and 28'
      });
    }

    // For now, just return success (in production, this would save to a scheduled jobs table)
    console.log(`Bill generation scheduled for day ${dayOfMonth} of each month by ${req.user.email}`);

    res.json({
      success: true,
      message: `Automatic bill generation scheduled for day ${dayOfMonth} of each month`,
      schedule: {
        dayOfMonth,
        autoGenerate,
        nextRun: new Date(new Date().getFullYear(), new Date().getMonth() + 1, dayOfMonth).toISOString()
      }
    });
  } catch (error) {
    console.error('Schedule bills error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to schedule bill generation'
    });
  }
});

// Get billing schedule (admin/manager only)
app.get('/api/bills/schedule', authenticateToken, (req, res) => {
  try {
    // Check permissions - admin or manager only
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin or manager can view billing schedule.'
      });
    }

    // For now, return mock schedule data (in production, this would fetch from database)
    const schedule = {
      enabled: true,
      dayOfMonth: 1,
      autoGenerate: true,
      nextRun: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toISOString(),
      lastRun: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()
    };

    res.json({
      success: true,
      data: schedule
    });
  } catch (error) {
    console.error('Get billing schedule error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch billing schedule'
    });
  }
});

// Delete bill (admin only)
app.delete('/api/bills/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;

    // Check permissions - admin only
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied. Only admin can delete bills.'
      });
    }

    // Check if bill exists
    const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
    if (!bill) {
      return res.status(404).json({
        success: false,
        error: 'Bill not found'
      });
    }

    // Check if bill has payments
    const payments = db.prepare('SELECT COUNT(*) as count FROM payments WHERE billId = ?').get(id);
    if (payments.count > 0) {
      return res.status(400).json({
        success: false,
        error: 'Cannot delete bill with existing payments. Delete payments first.'
      });
    }

    // Delete the bill
    db.prepare('DELETE FROM bills WHERE id = ?').run(id);

    console.log(`Bill deleted: ${id} by ${req.user.email}`);

    res.json({
      success: true,
      message: 'Bill deleted successfully'
    });
  } catch (error) {
    console.error('Delete bill error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete bill'
    });
  }
});

// Basic alerts, bills, payments, notifications routes
app.get('/api/alerts', authenticateToken, (req, res) => {
  try {
    let whereClause = req.user.role === 'customer' ? 'WHERE userId = ?' : '';
    let params = req.user.role === 'customer' ? [req.user.id] : [];

    const alerts = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      ${whereClause}
      ORDER BY a.createdAt DESC
      LIMIT 50
    `).all(...params);

    res.json({
      success: true,
      data: alerts
    });
  } catch (error) {
    console.error('Get alerts error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch alerts'
    });
  }
});

app.get('/api/bills', authenticateToken, (req, res) => {
  try {
    let whereClause = req.user.role === 'customer' ? 'WHERE userId = ?' : '';
    let params = req.user.role === 'customer' ? [req.user.id] : [];

    const bills = db.prepare(`
      SELECT b.*, u.name as userName
      FROM bills b
      JOIN users u ON b.userId = u.id
      ${whereClause}
      ORDER BY b.createdAt DESC
      LIMIT 50
    `).all(...params);

    res.json({
      success: true,
      data: bills
    });
  } catch (error) {
    console.error('Get bills error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch bills'
    });
  }
});

app.get('/api/payments', authenticateToken, (req, res) => {
  try {
    let whereClause = req.user.role === 'customer' ? 'WHERE p.userId = ?' : '';
    let params = req.user.role === 'customer' ? [req.user.id] : [];

    const payments = db.prepare(`
      SELECT p.*, u.name as userName
      FROM payments p
      JOIN users u ON p.userId = u.id
      ${whereClause}
      ORDER BY p.date DESC
      LIMIT 50
    `).all(...params);

    res.json({
      success: true,
      data: payments
    });
  } catch (error) {
    console.error('Get payments error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch payments'
    });
  }
});

app.get('/api/notifications', authenticateToken, (req, res) => {
  try {
    const { userId } = req.query;
    let notifications;

    if (req.user.role === 'admin') {
      // Admin can see all notifications or filter by specific userId
      if (userId) {
        notifications = db.prepare(`
          SELECT * FROM notifications 
          WHERE userId = ? 
          ORDER BY createdAt DESC 
          LIMIT 50
        `).all(userId);
      } else {
        notifications = db.prepare(`
          SELECT * FROM notifications 
          ORDER BY createdAt DESC 
          LIMIT 50
        `).all();
      }
    } else if (req.user.role === 'manager') {
      // Manager can see all notifications or filter by specific userId
      if (userId) {
        notifications = db.prepare(`
          SELECT * FROM notifications 
          WHERE userId = ? 
          ORDER BY createdAt DESC 
          LIMIT 50
        `).all(userId);
      } else {
        notifications = db.prepare(`
          SELECT * FROM notifications 
          ORDER BY createdAt DESC 
          LIMIT 50
        `).all();
      }
    } else {
      // Customer can only see their own notifications
      notifications = db.prepare(`
        SELECT * FROM notifications 
        WHERE userId = ? 
        ORDER BY createdAt DESC 
        LIMIT 50
      `).all(req.user.id);
    }

    res.json({
      success: true,
      data: notifications
    });
  } catch (error) {
    console.error('Get notifications error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch notifications'
    });
  }
});

// Mark notification as read
app.put('/api/notifications/:id/read', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    
    // Check if notification exists and user has permission
    const notification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
    
    if (!notification) {
      return res.status(404).json({
        success: false,
        error: 'Notification not found'
      });
    }
    
    // Check permissions (admin/manager can access any, customer only their own)
    if (req.user.role === 'customer' && notification.userId !== req.user.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }
    
    // Mark as read
    db.prepare('UPDATE notifications SET read = true WHERE id = ?').run(id);
    
    // Get updated notification
    const updatedNotification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
    
    res.json({
      success: true,
      data: updatedNotification
    });
  } catch (error) {
    console.error('Mark notification as read error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to mark notification as read'
    });
  }
});

// Mark all notifications as read
app.put('/api/notifications/mark-all-read', authenticateToken, (req, res) => {
  try {
    const { userId } = req.body;
    let notifications;
    
    if (req.user.role === 'admin' || req.user.role === 'manager') {
      // Admin/manager can mark all as read or filter by userId
      if (userId === 'all') {
        // Mark all notifications as read
        db.prepare('UPDATE notifications SET read = true').run();
        notifications = db.prepare('SELECT * FROM notifications ORDER BY createdAt DESC LIMIT 50').all();
      } else if (userId) {
        // Mark notifications for specific user as read
        db.prepare('UPDATE notifications SET read = true WHERE userId = ?').run(userId);
        notifications = db.prepare('SELECT * FROM notifications WHERE userId = ? ORDER BY createdAt DESC LIMIT 50').all(userId);
      } else {
        // Mark all notifications as read for admin/manager
        db.prepare('UPDATE notifications SET read = true').run();
        notifications = db.prepare('SELECT * FROM notifications ORDER BY createdAt DESC LIMIT 50').all();
      }
    } else {
      // Customer can only mark their own notifications as read
      db.prepare('UPDATE notifications SET read = true WHERE userId = ?').run(req.user.id);
      notifications = db.prepare('SELECT * FROM notifications WHERE userId = ? ORDER BY createdAt DESC LIMIT 50').all(req.user.id);
    }
    
    res.json({
      success: true,
      data: notifications
    });
  } catch (error) {
    console.error('Mark all notifications as read error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to mark all notifications as read'
    });
  }
});

// Create alert (admin/manager/employee only)
app.post('/api/alerts', authenticateToken, (req, res) => {
  try {
    const { meterId, userId, type, message } = req.body;
    
    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager' && req.user.role !== 'employee') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }
    
    if (!meterId || !userId || !type || !message) {
      return res.status(400).json({
        success: false,
        error: 'meterId, userId, type, and message are required'
      });
    }
    
    const alertId = `alert${Date.now()}`;
    
    db.prepare(`
      INSERT INTO alerts (id, meterId, userId, type, message, status, createdAt)
      VALUES (?, ?, ?, ?, ?, 'pending', ?)
    `).run(alertId, meterId, userId, type, message, new Date().toISOString());
    
    const alert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      WHERE a.id = ?
    `).get(alertId);
    
    res.status(201).json({
      success: true,
      data: alert
    });
  } catch (error) {
    console.error('Create alert error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create alert'
    });
  }
});

// Update alert status (admin/manager/employee only)
app.put('/api/alerts/:id/status', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    
    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager' && req.user.role !== 'employee') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }
    
    if (!status || !['pending', 'resolved'].includes(status)) {
      return res.status(400).json({
        success: false,
        error: 'Valid status (pending or resolved) is required'
      });
    }
    
    const updateData = { status };
    if (status === 'resolved') {
      updateData.resolvedAt = new Date().toISOString();
    }
    
    db.prepare(`
      UPDATE alerts 
      SET status = ?, resolvedAt = ?
      WHERE id = ?
    `).run(status, updateData.resolvedAt || null, id);
    
    const alert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      WHERE a.id = ?
    `).get(id);
    
    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }
    
    res.json({
      success: true,
      data: alert
    });
  } catch (error) {
    console.error('Update alert error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update alert'
    });
  }
});

// Create notification (admin/manager only)
app.post('/api/notifications', authenticateToken, (req, res) => {
  try {
    const { userId, title, message, type } = req.body;
    
    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }
    
    if (!userId || !title || !message || !type) {
      return res.status(400).json({
        success: false,
        error: 'userId, title, message, and type are required'
      });
    }
    
    const notificationId = `notif${Date.now()}`;
    
    db.prepare(`
      INSERT INTO notifications (id, userId, title, message, type, read, createdAt)
      VALUES (?, ?, ?, ?, ?, 0, ?)
    `).run(notificationId, userId, title, message, type, new Date().toISOString());
    
    const notification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(notificationId);
    
    res.status(201).json({
      success: true,
      data: notification
    });
  } catch (error) {
    console.error('Create notification error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create notification'
    });
  }
});

// Mark notification as read
app.put('/api/notifications/:id/read', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    
    // Users can only mark their own notifications as read
    const notification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
    
    if (!notification) {
      return res.status(404).json({
        success: false,
        error: 'Notification not found'
      });
    }
    
    if (req.user.role === 'customer' && req.user.id !== notification.userId) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }
    
    db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(id);
    
    const updatedNotification = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
    
    res.json({
      success: true,
      data: updatedNotification
    });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to mark notification as read'
    });
  }
});

// Mark all notifications as read
app.put('/api/notifications/mark-all-read', authenticateToken, (req, res) => {
  try {
    const { userId } = req.body;
    
    if (!userId) {
      return res.status(400).json({
        success: false,
        error: 'userId is required'
      });
    }
    
    // Users can only mark their own notifications as read
    if (req.user.role === 'customer' && req.user.id !== userId) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }
    
    db.prepare('UPDATE notifications SET read = 1 WHERE userId = ?').run(userId);
    
    const notifications = db.prepare(`
      SELECT * FROM notifications 
      WHERE userId = ? 
      ORDER BY createdAt DESC
    `).all(userId);
    
    res.json({
      success: true,
      data: notifications
    });
  } catch (error) {
    console.error('Mark all notifications read error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to mark all notifications as read'
    });
  }
});

// Billing rate management
app.get('/api/billing-rate', authenticateToken, (req, res) => {
  try {
    // Check permissions - admin only
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Get current billing rate
    const rate = db.prepare('SELECT * FROM billing_rates ORDER BY createdAt DESC LIMIT 1').get();

    res.json({
      success: true,
      data: rate
    });
  } catch (error) {
    console.error('Get billing rate error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch billing rate'
    });
  }
});

app.post('/api/billing-rate', authenticateToken, (req, res) => {
  try {
    const { ratePer1000L, description } = req.body;

    // Check permissions - admin only
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Validation
    if (!ratePer1000L || !description) {
      return res.status(400).json({
        success: false,
        error: 'Rate and description are required'
      });
    }

    if (ratePer1000L <= 0) {
      return res.status(400).json({
        success: false,
        error: 'Rate must be greater than 0'
      });
    }

    // Check if rate already exists
    const existingRate = db.prepare('SELECT id FROM billing_rates LIMIT 1').get();
    const rateId = existingRate ? existingRate.id : `rate${Date.now()}`;

    if (existingRate) {
      // Update existing rate
      db.prepare(`
        UPDATE billing_rates 
        SET ratePer1000L = ?, description = ?, updatedAt = ?
        WHERE id = ?
      `).run(ratePer1000L, description, new Date().toISOString(), rateId);
    } else {
      // Create new rate
      db.prepare(`
        INSERT INTO billing_rates (id, ratePer1000L, description, createdAt, updatedAt)
        VALUES (?, ?, ?, ?)
      `).run(rateId, ratePer1000L, description, new Date().toISOString(), new Date().toISOString());
    }

    // Get updated rate
    const updatedRate = db.prepare('SELECT * FROM billing_rates WHERE id = ?').get(rateId);

    console.log(`Billing rate set to KES ${ratePer1000L} per 1000L by ${req.user.email}`);

    res.status(201).json({
      success: true,
      data: updatedRate
    });
  } catch (error) {
    console.error('Set billing rate error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to set billing rate'
    });
  }
});

// Reports routes
app.get('/api/reports/usage', authenticateToken, (req, res) => {
  try {
    const userId = req.query.userId;
    const startDate = req.query.startDate;
    const endDate = req.query.endDate;
    const groupBy = req.query.groupBy || 'day'; // day, week, month

    // Build WHERE clause
    const whereConditions = [];
    const params = [];

    if (userId) {
      // Customers can only view their own reports
      if (req.user.role === 'customer' && userId !== req.user.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereConditions.push('mu.userId = ?');
      params.push(userId);
    } else if (req.user.role === 'customer') {
      whereConditions.push('mu.userId = ?');
      params.push(req.user.id);
    }

    if (startDate) {
      whereConditions.push('mu.createdAt >= ?');
      params.push(startDate);
    }

    if (endDate) {
      whereConditions.push('mu.createdAt <= ?');
      params.push(endDate);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    // Build GROUP BY clause
    let groupClause = '';
    let dateFormat = '';
    switch (groupBy) {
      case 'week':
        dateFormat = '%Y-%W';
        groupClause = `GROUP BY strftime('${dateFormat}', mu.createdAt)`;
        break;
      case 'month':
        dateFormat = '%Y-%m';
        groupClause = `GROUP BY strftime('${dateFormat}', mu.createdAt)`;
        break;
      default: // day
        dateFormat = '%Y-%m-%d';
        groupClause = `GROUP BY strftime('${dateFormat}', mu.createdAt)`;
    }

    const query = `
      SELECT 
        strftime('${dateFormat}', mu.createdAt) as period,
        SUM(mu.totalVolume) as totalVolume,
        AVG(mu.averageFlowRate) as avgFlowRate,
        MAX(mu.averageFlowRate) as maxFlowRate,
        COUNT(*) as recordCount
      FROM monthly_usage mu
      ${whereClause}
      ${groupClause}
      ORDER BY period
    `;

    const data = db.prepare(query).all(...params);

    return res.json({
      success: true,
      data: {
        reports: data,
        groupBy,
        period: { startDate, endDate }
      }
    });
  } catch (error) {
    console.error('Get usage reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch usage reports'
    });
  }
});

// Get revenue reports (admin/manager only)
app.get('/api/reports/revenue', authenticateToken, (req, res) => {
  try {
    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    const startDate = req.query.startDate;
    const endDate = req.query.endDate;
    const groupBy = req.query.groupBy || 'month'; // day, week, month, year

    // Build WHERE clause
    const whereConditions = [];
    const params = [];

    if (startDate) {
      whereConditions.push('p.date >= ?');
      params.push(startDate);
    }

    if (endDate) {
      whereConditions.push('p.date <= ?');
      params.push(endDate);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    // Build GROUP BY clause
    let groupClause = '';
    let dateFormat = '';
    switch (groupBy) {
      case 'day':
        dateFormat = '%Y-%m-%d';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
        break;
      case 'week':
        dateFormat = '%Y-%W';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
        break;
      case 'year':
        dateFormat = '%Y';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
        break;
      default: // month
        dateFormat = '%Y-%m';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
    }

    const query = `
      SELECT 
        strftime('${dateFormat}', p.date) as period,
        COUNT(*) as transactionCount,
        SUM(p.amount) as totalRevenue,
        AVG(p.amount) as avgAmount,
        p.method
      FROM payments p
      ${whereClause}
      ${groupClause}
      ORDER BY period
    `;

    const data = db.prepare(query).all(...params);

    // Get overall stats
    const statsQuery = `
      SELECT 
        COUNT(*) as totalTransactions,
        SUM(p.amount) as totalRevenue,
        AVG(p.amount) as avgAmount
      FROM payments p
      ${whereClause}
    `;
    const stats = db.prepare(statsQuery).get(...params);

    return res.json({
      success: true,
      data: {
        reports: data,
        stats: {
          totalTransactions: stats.totalTransactions || 0,
          totalRevenue: stats.totalRevenue || 0,
          avgAmount: stats.avgAmount || 0
        },
        groupBy,
        period: { startDate, endDate }
      }
    });
  } catch (error) {
    console.error('Get revenue reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch revenue reports'
    });
  }
});

// Get alerts reports (admin/manager only)
app.get('/api/reports/alerts', authenticateToken, (req, res) => {
  try {
    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    const startDate = req.query.startDate;
    const endDate = req.query.endDate;
    const type = req.query.type;
    const status = req.query.status;

    // Build WHERE clause
    const whereConditions = [];
    const params = [];

    if (startDate) {
      whereConditions.push('a.createdAt >= ?');
      params.push(startDate);
    }

    if (endDate) {
      whereConditions.push('a.createdAt <= ?');
      params.push(endDate);
    }

    if (type) {
      whereConditions.push('a.type = ?');
      params.push(type);
    }

    if (status) {
      whereConditions.push('a.status = ?');
      params.push(status);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    const query = `
      SELECT 
        a.type,
        a.status,
        COUNT(*) as count,
        strftime('%Y-%m', a.createdAt) as month
      FROM alerts a
      ${whereClause}
      GROUP BY a.type, a.status, strftime('%Y-%m', a.createdAt)
      ORDER BY month DESC, a.type, a.status
    `;

    const data = db.prepare(query).all(...params);

    // Get overall stats
    const statsQuery = `
      SELECT 
        COUNT(*) as totalAlerts,
        COUNT(CASE WHEN a.status = 'pending' THEN 1 END) as pendingAlerts,
        COUNT(CASE WHEN a.status = 'resolved' THEN 1 END) as resolvedAlerts
      FROM alerts a
      ${whereClause}
    `;
    const stats = db.prepare(statsQuery).get(...params);

    return res.json({
      success: true,
      data: {
        reports: data,
        stats: {
          totalAlerts: stats.totalAlerts || 0,
          pendingAlerts: stats.pendingAlerts || 0,
          resolvedAlerts: stats.resolvedAlerts || 0
        },
        period: { startDate, endDate }
      }
    });
  } catch (error) {
    console.error('Get alerts reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch alerts reports'
    });
  }
});

// Get user summary reports (admin/manager only)
app.get('/api/reports/users', authenticateToken, (req, res) => {
  try {
    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    const role = req.query.role;

    // Build WHERE clause
    const whereClause = role ? 'WHERE u.role = ?' : '';
    const params = role ? [role] : [];

    const query = `
      SELECT 
        u.role,
        COUNT(*) as userCount,
        MIN(u.createdAt) as earliestJoin,
        MAX(u.createdAt) as latestJoin
      FROM users u
      ${whereClause}
      GROUP BY u.role
      ORDER BY u.role
    `;

    const data = db.prepare(query).all(...params);

    // Get overall stats
    const statsQuery = 'SELECT COUNT(*) as totalUsers FROM users';
    const stats = db.prepare(statsQuery).get();

    return res.json({
      success: true,
      data: {
        reports: data,
        stats: {
          totalUsers: stats.totalUsers || 0
        }
      }
    });
  } catch (error) {
    console.error('Get user reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch user reports'
    });
  }
});

// Export reports to CSV (admin/manager only)
app.get('/api/reports/export/:type', authenticateToken, (req, res) => {
  try {
    // Check permissions
    if (req.user.role !== 'admin' && req.user.role !== 'manager') {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    const { type } = req.params;
    const startDate = req.query.startDate;
    const endDate = req.query.endDate;

    let csv = '';
    let filename = '';

    // Build WHERE clause
    const whereConditions = [];
    const params = [];

    if (startDate) {
      whereConditions.push('date >= ?');
      params.push(startDate);
    }

    if (endDate) {
      whereConditions.push('date <= ?');
      params.push(endDate);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    switch (type) {
      case 'usage':
        filename = `usage-report-${new Date().toISOString().split('T')[0]}.csv`;
        csv = 'Period,User ID,User Name,Meter ID,Volume (L),Flow Rate (L/min)\n';
        
        const usageQuery = `
          SELECT 
            ur.date as period,
            ur.userId,
            u.name as userName,
            ur.meterId,
            ur.volume,
            ur.flowRate
          FROM usage_records ur
          JOIN users u ON ur.userId = u.id
          ${whereClause.replace('date', 'ur.date')}
          ORDER BY ur.date
        `;
        const usageData = db.prepare(usageQuery).all(...params);
        
        usageData.forEach((row) => {
          csv += `${row.period},${row.userId},"${row.userName}",${row.meterId},${row.volume},${row.flowRate}\n`;
        });
        break;

      case 'payments':
        filename = `payments-report-${new Date().toISOString().split('T')[0]}.csv`;
        csv = 'Date,User ID,User Name,Bill ID,Amount,Method,Reference\n';
        
        const paymentsQuery = `
          SELECT 
            p.date,
            p.userId,
            u.name as userName,
            p.billId,
            p.amount,
            p.method,
            p.reference
          FROM payments p
          JOIN users u ON p.userId = u.id
          ${whereClause.replace('date', 'p.date')}
          ORDER BY p.date
        `;
        const paymentsData = db.prepare(paymentsQuery).all(...params);
        
        paymentsData.forEach((row) => {
          csv += `${row.date},${row.userId},"${row.userName}",${row.billId},${row.amount},${row.method},${row.reference}\n`;
        });
        break;

      default:
        return res.status(400).json({
          success: false,
          error: 'Invalid report type. Must be usage or payments'
        });
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    console.error('Export reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to export reports'
    });
  }
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Error:', err);
  res.status(500).json({
    success: false,
    error: 'Internal Server Error'
  });
});

// Start server
async function startServer() {
  try {
    initializeDatabase();
    
    const server = app.listen(PORT, () => {
      console.log(`🌊 AquaFlow Backend Server running on port ${PORT}`);
      console.log(`📊 Environment: ${process.env.NODE_ENV || 'development'}`);
      console.log(`✅ Database initialized successfully`);
      console.log(`🔐 API endpoints ready`);
      console.log(`⏰ Server started at ${new Date().toLocaleString()}`);
    });

    // Keep the process alive
    server.on('error', (error) => {
      console.error('❌ Server error:', error);
      if (error.code === 'EADDRINUSE') {
        console.error(`📍 Port ${PORT} is already in use`);
      }
      process.exit(1);
    });

    // Handle graceful shutdown
    process.on('SIGINT', () => {
      console.log('\n🛑 Received SIGINT, shutting down gracefully...');
      server.close(() => {
        console.log('✅ Server closed successfully');
        process.exit(0);
      });
    });

    process.on('SIGTERM', () => {
      console.log('\n🛑 Received SIGTERM, shutting down gracefully...');
      server.close(() => {
        console.log('✅ Server closed successfully');
        process.exit(0);
      });
    });

    // Prevent the process from exiting
    process.stdin.resume();

  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
