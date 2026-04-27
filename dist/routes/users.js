"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const init_1 = require("../database/init");
const auth_1 = require("../middleware/auth");
const logger_1 = require("../utils/logger");
const router = (0, express_1.Router)();
router.use(auth_1.authenticateToken);
router.get('/', (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const sortBy = req.query.sortBy || 'createdAt';
        const sortOrder = req.query.sortOrder || 'desc';
        const search = req.query.search || '';
        const offset = (page - 1) * limit;
        const db = (0, init_1.getDatabase)();
        let whereClause = '';
        let searchParams = [];
        if (search) {
            whereClause = 'WHERE name LIKE ? OR email LIKE ? OR phone LIKE ?';
            searchParams = [`%${search}%`, `%${search}%`, `%${search}%`];
        }
        const countQuery = `SELECT COUNT(*) as total FROM users ${whereClause}`;
        const countResult = db.prepare(countQuery).get(...searchParams);
        const total = countResult.total;
        const query = `
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users 
      ${whereClause}
      ORDER BY ${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
        const users = db.prepare(query).all(...searchParams, limit, offset);
        const response = {
            success: true,
            data: users,
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        };
        res.json(response);
    }
    catch (error) {
        logger_1.logger.error('Get users error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch users'
        });
    }
});
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(id);
        if (!user) {
            return res.status(404).json({
                success: false,
                error: 'User not found'
            });
        }
        if (req.user.role !== 'admin' && req.user.role !== 'manager' && req.user.id !== id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        res.json({
            success: true,
            data: user
        });
    }
    catch (error) {
        logger_1.logger.error('Get user error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch user'
        });
    }
});
router.put('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const { name, email, phone, address, role, avatar } = req.body;
        const db = (0, init_1.getDatabase)();
        const existingUser = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id);
        if (!existingUser) {
            return res.status(404).json({
                success: false,
                error: 'User not found'
            });
        }
        if (req.user.role !== 'admin' && req.user.id !== id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        if (role && req.user.role !== 'admin') {
            return res.status(403).json({
                success: false,
                error: 'Only admins can change user roles'
            });
        }
        if (email && email !== existingUser.email) {
            const emailCheck = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, id);
            if (emailCheck) {
                return res.status(409).json({
                    success: false,
                    error: 'Email already exists'
                });
            }
        }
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
        if (phone !== undefined) {
            updateFields.push('phone = ?');
            updateValues.push(phone);
        }
        if (address !== undefined) {
            updateFields.push('address = ?');
            updateValues.push(address);
        }
        if (role !== undefined && req.user.role === 'admin') {
            updateFields.push('role = ?');
            updateValues.push(role);
        }
        if (avatar !== undefined) {
            updateFields.push('avatar = ?');
            updateValues.push(avatar);
        }
        if (updateFields.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'No fields to update'
            });
        }
        updateValues.push(id);
        const query = `UPDATE users SET ${updateFields.join(', ')} WHERE id = ?`;
        db.prepare(query).run(...updateValues);
        const updatedUser = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(id);
        logger_1.logger.info(`User updated: ${id} by ${req.user.email}`);
        res.json({
            success: true,
            data: updatedUser
        });
    }
    catch (error) {
        logger_1.logger.error('Update user error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to update user'
        });
    }
});
router.delete('/:id', (0, auth_1.requireRole)(['admin']), (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const user = db.prepare('SELECT id, name FROM users WHERE id = ?').get(id);
        if (!user) {
            return res.status(404).json({
                success: false,
                error: 'User not found'
            });
        }
        if (req.user.id === id) {
            return res.status(400).json({
                success: false,
                error: 'Cannot delete your own account'
            });
        }
        db.prepare('DELETE FROM users WHERE id = ?').run(id);
        logger_1.logger.info(`User deleted: ${id} by ${req.user.email}`);
        res.json({
            success: true,
            message: 'User deleted successfully'
        });
    }
    catch (error) {
        logger_1.logger.error('Delete user error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to delete user'
        });
    }
});
exports.default = router;
//# sourceMappingURL=users.js.map