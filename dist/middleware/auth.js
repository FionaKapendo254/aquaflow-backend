"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.authenticateToken = authenticateToken;
exports.requireRole = requireRole;
exports.requireOwnership = requireOwnership;
exports.generateToken = generateToken;
exports.generateRefreshToken = generateRefreshToken;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const init_1 = require("../database/init");
const errorHandler_1 = require("./errorHandler");
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) {
        res.status(401).json({ success: false, error: 'Access token required' });
        return;
    }
    jsonwebtoken_1.default.verify(token, JWT_SECRET, (err, decoded) => {
        if (err) {
            res.status(403).json({ success: false, error: 'Invalid or expired token' });
            return;
        }
        req.user = decoded;
        next();
    });
}
function requireRole(allowedRoles) {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ success: false, error: 'Authentication required' });
            return;
        }
        if (!allowedRoles.includes(req.user.role)) {
            res.status(403).json({ success: false, error: 'Insufficient permissions' });
            return;
        }
        next();
    };
}
function requireOwnership(resourceUserIdField = 'userId') {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ success: false, error: 'Authentication required' });
            return;
        }
        if (req.user.role === 'admin' || req.user.role === 'manager') {
            next();
            return;
        }
        const resourceId = req.params.id;
        if (!resourceId) {
            res.status(400).json({ success: false, error: 'Resource ID required' });
            return;
        }
        try {
            const db = (0, init_1.getDatabase)();
            const query = `SELECT ${resourceUserIdField} FROM ${getTableNameFromEndpoint(req.path)} WHERE id = ?`;
            const result = db.prepare(query).get(resourceId);
            if (!result || result[resourceUserIdField] !== req.user.id) {
                res.status(403).json({ success: false, error: 'Access denied' });
                return;
            }
            next();
        }
        catch (error) {
            next((0, errorHandler_1.createError)('Failed to verify resource ownership', 500));
        }
    };
}
function getTableNameFromEndpoint(path) {
    if (path.includes('/meters'))
        return 'water_meters';
    if (path.includes('/usage'))
        return 'usage_records';
    if (path.includes('/alerts'))
        return 'alerts';
    if (path.includes('/bills'))
        return 'bills';
    if (path.includes('/payments'))
        return 'payments';
    if (path.includes('/notifications'))
        return 'notifications';
    return 'users';
}
function generateToken(user) {
    const { password, ...userWithoutPassword } = user;
    return jsonwebtoken_1.default.sign(userWithoutPassword, JWT_SECRET, { expiresIn: '24h' });
}
function generateRefreshToken(user) {
    const { password, ...userWithoutPassword } = user;
    return jsonwebtoken_1.default.sign(userWithoutPassword, JWT_SECRET, { expiresIn: '7d' });
}
//# sourceMappingURL=auth.js.map