import { Router, Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { getDatabase } from '../database/init';
import { User, ApiResponse } from '../types';
import { generateToken, generateRefreshToken, authenticateToken } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// Register endpoint
router.post('/register', async (req: any, res: Response) => {
  try {
    const { name, email, password, phone, address, role = 'customer' } = req.body;

    // Validation
    if (!name || !email || !password || !phone || !address) {
      return res.status(400).json({
        success: false,
        error: 'All fields are required'
      });
    }

    if (!['admin', 'manager', 'customer'].includes(role)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid role'
      });
    }

    const db = getDatabase();

    // Check if user already exists
    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingUser) {
      return res.status(409).json({
        success: false,
        error: 'User with this email already exists'
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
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

    // Get created user without password
    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(userId) as User;

    const token = generateToken(user);
    const refreshToken = generateRefreshToken(user);

    logger.info(`New user registered: ${email}`);

    res.status(201).json({
      success: true,
      data: {
        user,
        token,
        refreshToken
      }
    });
  } catch (error) {
    logger.error('Registration error:', error);
    res.status(500).json({
      success: false,
      error: 'Registration failed'
    });
  }
});

// Login endpoint
router.post('/login', async (req: any, res: Response) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Email and password are required'
      });
    }

    const db = getDatabase();

    // Get user
    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, password, createdAt, avatar
      FROM users WHERE email = ?
    `).get(email) as User & { password: string };

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      });
    }

    // Verify password
    const isValidPassword = await bcrypt.compare(password, user.password);
    if (!isValidPassword) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password'
      });
    }

    // Remove password from user object
    const { password: _, ...userWithoutPassword } = user;

    const token = generateToken(userWithoutPassword);
    const refreshToken = generateRefreshToken(userWithoutPassword);

    logger.info(`User logged in: ${email}`);

    res.json({
      success: true,
      data: {
        user: userWithoutPassword,
        token,
        refreshToken
      }
    });
  } catch (error) {
    logger.error('Login error:', error);
    res.status(500).json({
      success: false,
      error: 'Login failed'
    });
  }
});

// Refresh token endpoint
router.post('/refresh', async (req: any, res: Response) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({
        success: false,
        error: 'Refresh token is required'
      });
    }

    const jwt = await import('jsonwebtoken');
    const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

    // Verify refresh token
    const decoded = jwt.verify(refreshToken, JWT_SECRET) as User;

    // Get fresh user data
    const db = getDatabase();
    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(decoded.id) as User;

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid refresh token'
      });
    }

    const newToken = generateToken(user);
    const newRefreshToken = generateRefreshToken(user);

    res.json({
      success: true,
      data: {
        token: newToken,
        refreshToken: newRefreshToken
      }
    });
  } catch (error) {
    logger.error('Token refresh error:', error);
    res.status(401).json({
      success: false,
      error: 'Invalid refresh token'
    });
  }
});

// Get current user
router.get('/me', (req: any, res: Response) => {
  res.json({
    success: true,
    data: req.user
  });
});

// Logout endpoint (client-side token removal)
router.post('/logout', (req: any, res: Response) => {
  logger.info(`User logged out: ${req.user.email}`);
  res.json({
    success: true,
    message: 'Logged out successfully'
  });
});

export default router;
