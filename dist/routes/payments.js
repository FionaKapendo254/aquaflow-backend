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
        const sortBy = req.query.sortBy || 'date';
        const sortOrder = req.query.sortOrder || 'desc';
        const userId = req.query.userId;
        const method = req.query.method;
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
            whereConditions.push('p.userId = ?');
            params.push(userId);
        }
        else if (req.user.role === 'customer') {
            whereConditions.push('p.userId = ?');
            params.push(req.user.id);
        }
        if (method) {
            whereConditions.push('p.method = ?');
            params.push(method);
        }
        const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
        const countQuery = `SELECT COUNT(*) as total FROM payments p ${whereClause}`;
        const countResult = db.prepare(countQuery).get(...params);
        const total = countResult.total;
        const query = `
      SELECT p.*, b.periodStart, b.periodEnd, u.name as userName, u.email as userEmail
      FROM payments p
      JOIN bills b ON p.billId = b.id
      JOIN users u ON p.userId = u.id
      ${whereClause}
      ORDER BY p.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
        const payments = db.prepare(query).all(...params, limit, offset);
        const response = {
            success: true,
            data: payments,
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
        logger_1.logger.error('Get payments error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch payments'
        });
    }
});
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const payment = db.prepare(`
      SELECT p.*, b.periodStart, b.periodEnd, u.name as userName, u.email as userEmail
      FROM payments p
      JOIN bills b ON p.billId = b.id
      JOIN users u ON p.userId = u.id
      WHERE p.id = ?
    `).get(id);
        if (!payment) {
            return res.status(404).json({
                success: false,
                error: 'Payment not found'
            });
        }
        if (req.user.role === 'customer' && payment.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        return res.json({
            success: true,
            data: payment
        });
    }
    catch (error) {
        logger_1.logger.error('Get payment error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch payment'
        });
    }
});
router.post('/', (req, res) => {
    try {
        const { billId, amount, method } = req.body;
        if (!billId || !amount || !method) {
            return res.status(400).json({
                success: false,
                error: 'Bill ID, amount, and payment method are required'
            });
        }
        if (!['mpesa', 'card', 'bank'].includes(method)) {
            return res.status(400).json({
                success: false,
                error: 'Payment method must be mpesa, card, or bank'
            });
        }
        const db = (0, init_1.getDatabase)();
        const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId);
        if (!bill) {
            return res.status(400).json({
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
        if (amount !== bill.amount) {
            return res.status(400).json({
                success: false,
                error: 'Payment amount must match bill amount'
            });
        }
        if (bill.status === 'paid') {
            return res.status(400).json({
                success: false,
                error: 'Bill is already paid'
            });
        }
        const generateReference = (method) => {
            const prefix = method === 'mpesa' ? 'QKJ' : method === 'card' ? 'TXN' : 'BNK';
            const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
            let result = prefix + '-';
            for (let i = 0; i < 10; i++) {
                result += chars.charAt(Math.floor(Math.random() * chars.length));
            }
            return result;
        };
        const paymentId = `p${Date.now()}`;
        const reference = generateReference(method);
        setTimeout(() => {
            try {
                db.prepare(`
          INSERT INTO payments (id, billId, userId, amount, method, reference, date)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(paymentId, billId, bill.userId, amount, method, reference, new Date().toISOString());
                db.prepare('UPDATE bills SET status = ? WHERE id = ?').run('paid', billId);
                logger_1.logger.info(`Payment processed: ${paymentId} for bill ${billId} by ${req.user.email}`);
            }
            catch (error) {
                logger_1.logger.error('Payment processing error:', error);
            }
        }, 2000);
        logger_1.logger.info(`Payment initiated: ${paymentId} for bill ${billId} by ${req.user.email}`);
        return res.status(201).json({
            success: true,
            data: {
                id: paymentId,
                billId,
                userId: bill.userId,
                amount,
                method,
                reference,
                date: new Date().toISOString(),
                status: 'processing'
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Create payment error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to create payment'
        });
    }
});
router.get('/:id/status', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const payment = db.prepare(`
      SELECT p.*, b.status as billStatus
      FROM payments p
      JOIN bills b ON p.billId = b.id
      WHERE p.id = ?
    `).get(id);
        if (!payment) {
            return res.status(404).json({
                success: false,
                error: 'Payment not found'
            });
        }
        if (req.user.role === 'customer' && payment.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        return res.json({
            success: true,
            data: {
                id: payment.id,
                status: payment.billStatus === 'paid' ? 'completed' : 'processing',
                reference: payment.reference,
                amount: payment.amount,
                method: payment.method
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Get payment status error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch payment status'
        });
    }
});
exports.default = router;
//# sourceMappingURL=payments.js.map