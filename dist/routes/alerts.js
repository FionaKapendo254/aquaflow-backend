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
        const status = req.query.status;
        const type = req.query.type;
        const userId = req.query.userId;
        const offset = (page - 1) * limit;
        const db = (0, init_1.getDatabase)();
        const whereConditions = [];
        const params = [];
        if (userId) {
            if (req.user.role === 'customer' && userId !== req.user.id) {
                return res.status(403).json({
                    success: false,
                    error: 'Access denied'
                });
            }
            whereConditions.push('a.userId = ?');
            params.push(userId);
        }
        else if (req.user.role === 'customer') {
            whereConditions.push('a.userId = ?');
            params.push(req.user.id);
        }
        if (status) {
            whereConditions.push('a.status = ?');
            params.push(status);
        }
        if (type) {
            whereConditions.push('a.type = ?');
            params.push(type);
        }
        const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
        const countQuery = `SELECT COUNT(*) as total FROM alerts a ${whereClause}`;
        const countResult = db.prepare(countQuery).get(...params);
        const total = countResult.total;
        const query = `
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      ${whereClause}
      ORDER BY a.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
        const alerts = db.prepare(query).all(...params, limit, offset);
        const response = {
            success: true,
            data: alerts,
            pagination: {
                page,
                limit,
                total,
                pages: Math.ceil(total / limit)
            }
        };
        return res.json(response);
    }
    catch (error) {
        logger_1.logger.error('Get alerts error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch alerts'
        });
    }
});
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const alert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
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
        if (req.user.role === 'customer' && alert.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        return res.json({
            success: true,
            data: alert
        });
    }
    catch (error) {
        logger_1.logger.error('Get alert error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch alert'
        });
    }
});
router.post('/', (0, auth_1.requireRole)(['admin', 'manager']), (req, res) => {
    try {
        const { meterId, userId, type, message, status = 'pending' } = req.body;
        if (!meterId || !userId || !type || !message) {
            return res.status(400).json({
                success: false,
                error: 'Meter ID, user ID, type, and message are required'
            });
        }
        if (!['leak', 'overconsumption', 'maintenance'].includes(type)) {
            return res.status(400).json({
                success: false,
                error: 'Type must be leak, overconsumption, or maintenance'
            });
        }
        if (!['pending', 'resolved'].includes(status)) {
            return res.status(400).json({
                success: false,
                error: 'Status must be pending or resolved'
            });
        }
        const db = (0, init_1.getDatabase)();
        const meter = db.prepare('SELECT id FROM water_meters WHERE id = ?').get(meterId);
        if (!meter) {
            return res.status(400).json({
                success: false,
                error: 'Meter not found'
            });
        }
        const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
        if (!user) {
            return res.status(400).json({
                success: false,
                error: 'User not found'
            });
        }
        const alertId = `a${Date.now()}`;
        db.prepare(`
      INSERT INTO alerts (id, meterId, userId, type, message, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(alertId, meterId, userId, type, message, status, new Date().toISOString());
        const alert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      WHERE a.id = ?
    `).get(alertId);
        logger_1.logger.info(`Alert created: ${alertId} by ${req.user.email}`);
        return res.status(201).json({
            success: true,
            data: alert
        });
    }
    catch (error) {
        logger_1.logger.error('Create alert error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to create alert'
        });
    }
});
router.put('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const { status, resolvedAt } = req.body;
        const db = (0, init_1.getDatabase)();
        const existingAlert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
        if (!existingAlert) {
            return res.status(404).json({
                success: false,
                error: 'Alert not found'
            });
        }
        if (req.user.role === 'customer' && existingAlert.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        const updateFields = [];
        const updateValues = [];
        if (status !== undefined) {
            if (!['pending', 'resolved'].includes(status)) {
                return res.status(400).json({
                    success: false,
                    error: 'Status must be pending or resolved'
                });
            }
            updateFields.push('status = ?');
            updateValues.push(status);
            if (status === 'resolved' && existingAlert.status !== 'resolved') {
                updateFields.push('resolvedAt = ?');
                updateValues.push(resolvedAt || new Date().toISOString());
            }
        }
        if (resolvedAt !== undefined) {
            updateFields.push('resolvedAt = ?');
            updateValues.push(resolvedAt);
        }
        if (updateFields.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'No fields to update'
            });
        }
        updateValues.push(id);
        const query = `UPDATE alerts SET ${updateFields.join(', ')} WHERE id = ?`;
        db.prepare(query).run(...updateValues);
        const updatedAlert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      WHERE a.id = ?
    `).get(id);
        logger_1.logger.info(`Alert updated: ${id} by ${req.user.email}`);
        return res.json({
            success: true,
            data: updatedAlert
        });
    }
    catch (error) {
        logger_1.logger.error('Update alert error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to update alert'
        });
    }
});
router.delete('/:id', (0, auth_1.requireRole)(['admin', 'manager']), (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const alert = db.prepare('SELECT id, type FROM alerts WHERE id = ?').get(id);
        if (!alert) {
            return res.status(404).json({
                success: false,
                error: 'Alert not found'
            });
        }
        db.prepare('DELETE FROM alerts WHERE id = ?').run(id);
        logger_1.logger.info(`Alert deleted: ${id} by ${req.user.email}`);
        return res.json({
            success: true,
            message: 'Alert deleted successfully'
        });
    }
    catch (error) {
        logger_1.logger.error('Delete alert error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to delete alert'
        });
    }
});
exports.default = router;
//# sourceMappingURL=alerts.js.map