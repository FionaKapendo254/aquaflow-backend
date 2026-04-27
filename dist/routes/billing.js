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
        if (userId) {
            if (req.user.role === 'customer' && userId !== req.user.id) {
                return res.status(403).json({
                    success: false,
                    error: 'Access denied'
                });
            }
            whereConditions.push('b.userId = ?');
            params.push(userId);
        }
        else if (req.user.role === 'customer') {
            whereConditions.push('b.userId = ?');
            params.push(req.user.id);
        }
        if (status) {
            whereConditions.push('b.status = ?');
            params.push(status);
        }
        const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
        const countQuery = `SELECT COUNT(*) as total FROM bills b ${whereClause}`;
        const countResult = db.prepare(countQuery).get(...params);
        const total = countResult.total;
        const query = `
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      ${whereClause}
      ORDER BY b.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
        const bills = db.prepare(query).all(...params, limit, offset);
        const response = {
            success: true,
            data: bills,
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
        logger_1.logger.error('Get bills error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch bills'
        });
    }
});
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const bill = db.prepare(`
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      WHERE b.id = ?
    `).get(id);
        if (!bill) {
            return res.status(404).json({
                success: false,
                error: 'Bill not found'
            });
        }
        if (req.user.role === 'customer' && bill.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        return res.json({
            success: true,
            data: bill
        });
    }
    catch (error) {
        logger_1.logger.error('Get bill error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch bill'
        });
    }
});
router.post('/', (0, auth_1.requireRole)(['admin', 'manager']), (req, res) => {
    try {
        const { userId, periodStart, periodEnd, consumption, amount, status = 'unpaid' } = req.body;
        if (!userId || !periodStart || !periodEnd || consumption === undefined || amount === undefined) {
            return res.status(400).json({
                success: false,
                error: 'User ID, period start, period end, consumption, and amount are required'
            });
        }
        if (!['paid', 'unpaid', 'overdue'].includes(status)) {
            return res.status(400).json({
                success: false,
                error: 'Status must be paid, unpaid, or overdue'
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
        const billId = `b${Date.now()}`;
        db.prepare(`
      INSERT INTO bills (id, userId, periodStart, periodEnd, consumption, amount, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(billId, userId, periodStart, periodEnd, consumption, amount, status, new Date().toISOString());
        const bill = db.prepare(`
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      WHERE b.id = ?
    `).get(billId);
        logger_1.logger.info(`Bill created: ${billId} by ${req.user.email}`);
        return res.status(201).json({
            success: true,
            data: bill
        });
    }
    catch (error) {
        logger_1.logger.error('Create bill error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to create bill'
        });
    }
});
router.put('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const { status, amount, consumption, periodStart, periodEnd } = req.body;
        const db = (0, init_1.getDatabase)();
        const existingBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
        if (!existingBill) {
            return res.status(404).json({
                success: false,
                error: 'Bill not found'
            });
        }
        if (req.user.role === 'customer' && existingBill.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        const updateFields = [];
        const updateValues = [];
        if (status !== undefined) {
            if (!['paid', 'unpaid', 'overdue'].includes(status)) {
                return res.status(400).json({
                    success: false,
                    error: 'Status must be paid, unpaid, or overdue'
                });
            }
            if (req.user.role === 'customer') {
                return res.status(403).json({
                    success: false,
                    error: 'Cannot change bill status'
                });
            }
            updateFields.push('status = ?');
            updateValues.push(status);
        }
        if (amount !== undefined) {
            if (req.user.role === 'customer') {
                return res.status(403).json({
                    success: false,
                    error: 'Cannot change bill amount'
                });
            }
            updateFields.push('amount = ?');
            updateValues.push(amount);
        }
        if (consumption !== undefined) {
            if (req.user.role === 'customer') {
                return res.status(403).json({
                    success: false,
                    error: 'Cannot change bill consumption'
                });
            }
            updateFields.push('consumption = ?');
            updateValues.push(consumption);
        }
        if (periodStart !== undefined) {
            if (req.user.role === 'customer') {
                return res.status(403).json({
                    success: false,
                    error: 'Cannot change billing period'
                });
            }
            updateFields.push('periodStart = ?');
            updateValues.push(periodStart);
        }
        if (periodEnd !== undefined) {
            if (req.user.role === 'customer') {
                return res.status(403).json({
                    success: false,
                    error: 'Cannot change billing period'
                });
            }
            updateFields.push('periodEnd = ?');
            updateValues.push(periodEnd);
        }
        if (updateFields.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'No fields to update'
            });
        }
        updateValues.push(id);
        const query = `UPDATE bills SET ${updateFields.join(', ')} WHERE id = ?`;
        db.prepare(query).run(...updateValues);
        const updatedBill = db.prepare(`
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      WHERE b.id = ?
    `).get(id);
        logger_1.logger.info(`Bill updated: ${id} by ${req.user.email}`);
        return res.json({
            success: true,
            data: updatedBill
        });
    }
    catch (error) {
        logger_1.logger.error('Update bill error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to update bill'
        });
    }
});
router.delete('/:id', (0, auth_1.requireRole)(['admin']), (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const bill = db.prepare('SELECT id, amount FROM bills WHERE id = ?').get(id);
        if (!bill) {
            return res.status(404).json({
                success: false,
                error: 'Bill not found'
            });
        }
        db.prepare('DELETE FROM bills WHERE id = ?').run(id);
        logger_1.logger.info(`Bill deleted: ${id} by ${req.user.email}`);
        return res.json({
            success: true,
            message: 'Bill deleted successfully'
        });
    }
    catch (error) {
        logger_1.logger.error('Delete bill error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to delete bill'
        });
    }
});
router.post('/generate', (0, auth_1.requireRole)(['admin']), (req, res) => {
    try {
        const { periodStart, periodEnd, ratePerLiter = 0.5 } = req.body;
        if (!periodStart || !periodEnd) {
            return res.status(400).json({
                success: false,
                error: 'Period start and end dates are required'
            });
        }
        const db = (0, init_1.getDatabase)();
        const customers = db.prepare('SELECT id FROM users WHERE role = ?').all('customer');
        let generatedCount = 0;
        for (const customer of customers) {
            const consumptionResult = db.prepare(`
        SELECT SUM(ur.volume) as totalConsumption
        FROM usage_records ur
        JOIN water_meters m ON ur.meterId = m.id
        WHERE ur.userId = ? AND ur.date >= ? AND ur.date <= ?
      `).get(customer.id, periodStart, periodEnd);
            const consumption = consumptionResult?.totalConsumption || 0;
            if (consumption > 0) {
                const amount = Math.round(consumption * ratePerLiter);
                const billId = `b${Date.now()}-${customer.id}`;
                const existingBill = db.prepare(`
          SELECT id FROM bills 
          WHERE userId = ? AND periodStart = ? AND periodEnd = ?
        `).get(customer.id, periodStart, periodEnd);
                if (!existingBill) {
                    db.prepare(`
            INSERT INTO bills (id, userId, periodStart, periodEnd, consumption, amount, status, createdAt)
            VALUES (?, ?, ?, ?, ?, ?, 'unpaid', ?)
          `).run(billId, customer.id, periodStart, periodEnd, consumption, amount, new Date().toISOString());
                    generatedCount++;
                }
            }
        }
        logger_1.logger.info(`Generated ${generatedCount} bills by ${req.user.email}`);
        return res.json({
            success: true,
            data: {
                generatedCount,
                periodStart,
                periodEnd,
                ratePerLiter
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Generate bills error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to generate bills'
        });
    }
});
exports.default = router;
//# sourceMappingURL=billing.js.map