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
        const userId = req.query.userId;
        const offset = (page - 1) * limit;
        const db = (0, init_1.getDatabase)();
        const whereConditions = [];
        const params = [];
        if (status) {
            whereConditions.push('status = ?');
            params.push(status);
        }
        if (userId) {
            if (req.user.role === 'customer' && userId !== req.user.id) {
                return res.status(403).json({
                    success: false,
                    error: 'Access denied'
                });
            }
            whereConditions.push('userId = ?');
            params.push(userId);
        }
        else if (req.user.role === 'customer') {
            whereConditions.push('userId = ?');
            params.push(req.user.id);
        }
        const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
        const countQuery = `SELECT COUNT(*) as total FROM water_meters ${whereClause}`;
        const countResult = db.prepare(countQuery).get(...params);
        const total = countResult.total;
        const query = `
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      ${whereClause}
      ORDER BY m.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
        const meters = db.prepare(query).all(...params, limit, offset);
        const response = {
            success: true,
            data: meters,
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
        logger_1.logger.error('Get meters error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch meters'
        });
    }
});
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const meter = db.prepare(`
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      WHERE m.id = ?
    `).get(id);
        if (!meter) {
            return res.status(404).json({
                success: false,
                error: 'Meter not found'
            });
        }
        if (req.user.role === 'customer' && meter.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        res.json({
            success: true,
            data: meter
        });
    }
    catch (error) {
        logger_1.logger.error('Get meter error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch meter'
        });
    }
});
router.post('/', (0, auth_1.requireRole)(['admin', 'manager']), (req, res) => {
    try {
        const { serialNumber, userId, location, installDate, status = 'active', lastReading = 0 } = req.body;
        if (!serialNumber || !userId || !location || !installDate) {
            return res.status(400).json({
                success: false,
                error: 'Serial number, user ID, location, and install date are required'
            });
        }
        if (!['active', 'inactive'].includes(status)) {
            return res.status(400).json({
                success: false,
                error: 'Status must be either active or inactive'
            });
        }
        const db = (0, init_1.getDatabase)();
        const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
        if (!user) {
            return res.status(400).json({
                success: false,
                error: 'User not found'
            });
        }
        const existingMeter = db.prepare('SELECT id FROM water_meters WHERE serialNumber = ?').get(serialNumber);
        if (existingMeter) {
            return res.status(409).json({
                success: false,
                error: 'Serial number already exists'
            });
        }
        const meterId = `m${Date.now()}`;
        db.prepare(`
      INSERT INTO water_meters (id, serialNumber, userId, location, installDate, status, lastReading)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(meterId, serialNumber, userId, location, installDate, status, lastReading);
        const meter = db.prepare(`
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      WHERE m.id = ?
    `).get(meterId);
        logger_1.logger.info(`New meter created: ${meterId} by ${req.user.email}`);
        res.status(201).json({
            success: true,
            data: meter
        });
    }
    catch (error) {
        logger_1.logger.error('Create meter error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to create meter'
        });
    }
});
router.put('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const { serialNumber, userId, location, installDate, status, lastReading } = req.body;
        const db = (0, init_1.getDatabase)();
        const existingMeter = db.prepare('SELECT * FROM water_meters WHERE id = ?').get(id);
        if (!existingMeter) {
            return res.status(404).json({
                success: false,
                error: 'Meter not found'
            });
        }
        if (req.user.role === 'customer' && existingMeter.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        const updateFields = [];
        const updateValues = [];
        if (serialNumber !== undefined) {
            const serialCheck = db.prepare('SELECT id FROM water_meters WHERE serialNumber = ? AND id != ?').get(serialNumber, id);
            if (serialCheck) {
                return res.status(409).json({
                    success: false,
                    error: 'Serial number already exists'
                });
            }
            updateFields.push('serialNumber = ?');
            updateValues.push(serialNumber);
        }
        if (userId !== undefined) {
            if (req.user.role === 'customer') {
                return res.status(403).json({
                    success: false,
                    error: 'Cannot change meter assignment'
                });
            }
            const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
            if (!user) {
                return res.status(400).json({
                    success: false,
                    error: 'User not found'
                });
            }
            updateFields.push('userId = ?');
            updateValues.push(userId);
        }
        if (location !== undefined) {
            updateFields.push('location = ?');
            updateValues.push(location);
        }
        if (installDate !== undefined) {
            updateFields.push('installDate = ?');
            updateValues.push(installDate);
        }
        if (status !== undefined) {
            if (!['active', 'inactive'].includes(status)) {
                return res.status(400).json({
                    success: false,
                    error: 'Status must be either active or inactive'
                });
            }
            updateFields.push('status = ?');
            updateValues.push(status);
        }
        if (lastReading !== undefined) {
            updateFields.push('lastReading = ?');
            updateValues.push(lastReading);
        }
        if (updateFields.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'No fields to update'
            });
        }
        updateValues.push(id);
        const query = `UPDATE water_meters SET ${updateFields.join(', ')} WHERE id = ?`;
        db.prepare(query).run(...updateValues);
        const updatedMeter = db.prepare(`
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      WHERE m.id = ?
    `).get(id);
        logger_1.logger.info(`Meter updated: ${id} by ${req.user.email}`);
        res.json({
            success: true,
            data: updatedMeter
        });
    }
    catch (error) {
        logger_1.logger.error('Update meter error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to update meter'
        });
    }
});
router.delete('/:id', (0, auth_1.requireRole)(['admin', 'manager']), (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const meter = db.prepare('SELECT id, serialNumber FROM water_meters WHERE id = ?').get(id);
        if (!meter) {
            return res.status(404).json({
                success: false,
                error: 'Meter not found'
            });
        }
        db.prepare('DELETE FROM water_meters WHERE id = ?').run(id);
        logger_1.logger.info(`Meter deleted: ${id} by ${req.user.email}`);
        res.json({
            success: true,
            message: 'Meter deleted successfully'
        });
    }
    catch (error) {
        logger_1.logger.error('Delete meter error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to delete meter'
        });
    }
});
exports.default = router;
//# sourceMappingURL=meters.js.map