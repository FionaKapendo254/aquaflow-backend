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
const express_1 = require("express");
const bcrypt_1 = __importDefault(require("bcrypt"));
const init_1 = require("../database/init");
const auth_1 = require("../middleware/auth");
const logger_1 = require("../utils/logger");
const router = (0, express_1.Router)();
router.post('/register', async (req, res) => {
    try {
        const { name, email, password, phone, address, role = 'customer' } = req.body;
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
        const db = (0, init_1.getDatabase)();
        const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existingUser) {
            return res.status(409).json({
                success: false,
                error: 'User with this email already exists'
            });
        }
        const hashedPassword = await bcrypt_1.default.hash(password, 10);
        const userId = `u${Date.now()}`;
        db.prepare(`
      INSERT INTO users (id, name, email, role, phone, address, password, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(userId, name, email, role, phone, address, hashedPassword, new Date().toISOString());
        const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(userId);
        const token = (0, auth_1.generateToken)(user);
        const refreshToken = (0, auth_1.generateRefreshToken)(user);
        logger_1.logger.info(`New user registered: ${email}`);
        res.status(201).json({
            success: true,
            data: {
                user,
                token,
                refreshToken
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Registration error:', error);
        res.status(500).json({
            success: false,
            error: 'Registration failed'
        });
    }
});
router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                error: 'Email and password are required'
            });
        }
        const db = (0, init_1.getDatabase)();
        const user = db.prepare(`
      SELECT id, name, email, role, phone, address, password, createdAt, avatar
      FROM users WHERE email = ?
    `).get(email);
        if (!user) {
            return res.status(401).json({
                success: false,
                error: 'Invalid email or password'
            });
        }
        const isValidPassword = await bcrypt_1.default.compare(password, user.password);
        if (!isValidPassword) {
            return res.status(401).json({
                success: false,
                error: 'Invalid email or password'
            });
        }
        const { password: _, ...userWithoutPassword } = user;
        const token = (0, auth_1.generateToken)(userWithoutPassword);
        const refreshToken = (0, auth_1.generateRefreshToken)(userWithoutPassword);
        logger_1.logger.info(`User logged in: ${email}`);
        res.json({
            success: true,
            data: {
                user: userWithoutPassword,
                token,
                refreshToken
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Login error:', error);
        res.status(500).json({
            success: false,
            error: 'Login failed'
        });
    }
});
router.post('/refresh', async (req, res) => {
    try {
        const { refreshToken } = req.body;
        if (!refreshToken) {
            return res.status(400).json({
                success: false,
                error: 'Refresh token is required'
            });
        }
        const jwt = await Promise.resolve().then(() => __importStar(require('jsonwebtoken')));
        const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
        const decoded = jwt.verify(refreshToken, JWT_SECRET);
        const db = (0, init_1.getDatabase)();
        const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(decoded.id);
        if (!user) {
            return res.status(401).json({
                success: false,
                error: 'Invalid refresh token'
            });
        }
        const newToken = (0, auth_1.generateToken)(user);
        const newRefreshToken = (0, auth_1.generateRefreshToken)(user);
        res.json({
            success: true,
            data: {
                token: newToken,
                refreshToken: newRefreshToken
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Token refresh error:', error);
        res.status(401).json({
            success: false,
            error: 'Invalid refresh token'
        });
    }
});
router.get('/me', (req, res) => {
    res.json({
        success: true,
        data: req.user
    });
});
router.post('/logout', (req, res) => {
    logger_1.logger.info(`User logged out: ${req.user.email}`);
    res.json({
        success: true,
        message: 'Logged out successfully'
    });
});
exports.default = router;
//# sourceMappingURL=auth.js.map