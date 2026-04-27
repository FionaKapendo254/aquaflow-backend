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
        const meterId = req.query.meterId;
        const startDate = req.query.startDate;
        const endDate = req.query.endDate;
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
            whereConditions.push('ur.userId = ?');
            params.push(userId);
        }
        else if (req.user.role === 'customer') {
            whereConditions.push('ur.userId = ?');
            params.push(req.user.id);
        }
        if (meterId) {
            whereConditions.push('ur.meterId = ?');
            params.push(meterId);
        }
        if (startDate) {
            whereConditions.push('ur.date >= ?');
            params.push(startDate);
        }
        if (endDate) {
            whereConditions.push('ur.date <= ?');
            params.push(endDate);
        }
        const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
        const countQuery = `SELECT COUNT(*) as total FROM usage_records ur ${whereClause}`;
        const countResult = db.prepare(countQuery).get(...params);
        const total = countResult.total;
        const query = `
      SELECT ur.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      ${whereClause}
      ORDER BY ur.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
        const records = db.prepare(query).all(...params, limit, offset);
        const response = {
            success: true,
            data: records,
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
        logger_1.logger.error('Get usage records error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch usage records'
        });
    }
});
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const record = db.prepare(`
      SELECT ur.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      WHERE ur.id = ?
    `).get(id);
        if (!record) {
            return res.status(404).json({
                success: false,
                error: 'Usage record not found'
            });
        }
        if (req.user.role === 'customer' && record.userId !== req.user.id) {
            return res.status(403).json({
                success: false,
                error: 'Access denied'
            });
        }
        res.json({
            success: true,
            data: record
        });
    }
    catch (error) {
        logger_1.logger.error('Get usage record error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch usage record'
        });
    }
});
router.post('/', (req, res) => {
    try {
        const { meterId, date, volume, flowRate } = req.body;
        if (!meterId || !date || volume === undefined || flowRate === undefined) {
            return res.status(400).json({
                success: false,
                error: 'Meter ID, date, volume, and flow rate are required'
            });
        }
        const db = (0, init_1.getDatabase)();
        const meter = db.prepare('SELECT * FROM water_meters WHERE id = ?').get(meterId);
        if (!meter) {
            return res.status(400).json({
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
        const existingRecord = db.prepare('SELECT id FROM usage_records WHERE meterId = ? AND date = ?').get(meterId, date);
        if (existingRecord) {
            return res.status(409).json({
                success: false,
                error: 'Usage record already exists for this meter and date'
            });
        }
        const recordId = `ur-${meterId}-${Date.now()}`;
        db.prepare(`
      INSERT INTO usage_records (id, meterId, userId, date, volume, flowRate)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(recordId, meterId, meter.userId, date, volume, flowRate);
        db.prepare('UPDATE water_meters SET lastReading = ? WHERE id = ?').run(volume, meterId);
        const record = db.prepare(`
      SELECT ur.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      WHERE ur.id = ?
    `).get(recordId);
        checkForAlerts(db, meterId, meter.userId, volume, flowRate, date);
        logger_1.logger.info(`Usage record created: ${recordId} by ${req.user.email}`);
        res.status(201).json({
            success: true,
            data: record
        });
    }
    catch (error) {
        logger_1.logger.error('Create usage record error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to create usage record'
        });
    }
});
router.get('/analytics/summary', (req, res) => {
    try {
        const userId = req.query.userId;
        const period = req.query.period || 'month';
        const db = (0, init_1.getDatabase)();
        let dateCondition = '';
        let dateFormat = '';
        switch (period) {
            case 'week':
                dateCondition = "date >= date('now', '-7 days')";
                dateFormat = '%Y-%m-%d';
                break;
            case 'month':
                dateCondition = "date >= date('now', '-30 days')";
                dateFormat = '%Y-%m-%d';
                break;
            case 'year':
                dateCondition = "date >= date('now', '-365 days')";
                dateFormat = '%Y-%m';
                break;
            default:
                dateCondition = "date >= date('now', '-30 days')";
                dateFormat = '%Y-%m-%d';
        }
        let whereClause = `WHERE ${dateCondition}`;
        let params = [];
        if (userId) {
            if (req.user.role === 'customer' && userId !== req.user.id) {
                return res.status(403).json({
                    success: false,
                    error: 'Access denied'
                });
            }
            whereClause += ' AND ur.userId = ?';
            params.push(userId);
        }
        else if (req.user.role === 'customer') {
            whereClause += ' AND ur.userId = ?';
            params.push(req.user.id);
        }
        const dailyQuery = `
      SELECT 
        strftime('${dateFormat}', ur.date) as period,
        SUM(ur.volume) as totalVolume,
        AVG(ur.flowRate) as avgFlowRate,
        COUNT(*) as recordCount
      FROM usage_records ur
      ${whereClause}
      GROUP BY strftime('${dateFormat}', ur.date)
      ORDER BY period
    `;
        const dailyData = db.prepare(dailyQuery).all(...params);
        const statsQuery = `
      SELECT 
        SUM(ur.volume) as totalVolume,
        AVG(ur.flowRate) as avgFlowRate,
        MAX(ur.flowRate) as maxFlowRate,
        MIN(ur.flowRate) as minFlowRate,
        COUNT(*) as totalRecords
      FROM usage_records ur
      ${whereClause}
    `;
        const stats = db.prepare(statsQuery).get(...params);
        res.json({
            success: true,
            data: {
                dailyData,
                stats: {
                    totalVolume: stats.totalVolume || 0,
                    avgFlowRate: stats.avgFlowRate || 0,
                    maxFlowRate: stats.maxFlowRate || 0,
                    minFlowRate: stats.minFlowRate || 0,
                    totalRecords: stats.totalRecords || 0
                }
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Get usage analytics error:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch usage analytics'
        });
    }
});
function checkForAlerts(db, meterId, userId, volume, flowRate, date) {
    try {
        if (flowRate > 10) {
            const alertId = `a${Date.now()}`;
            db.prepare(`
        INSERT INTO alerts (id, meterId, userId, type, message, status, createdAt)
        VALUES (?, ?, ?, 'leak', ?, 'pending', ?)
      `).run(alertId, meterId, userId, `High flow rate detected: ${flowRate.toFixed(2)} L/min - possible leak`, new Date().toISOString());
        }
        const avgQuery = `
      SELECT AVG(volume) as avgVolume 
      FROM usage_records 
      WHERE meterId = ? AND date != ? AND date >= date('now', '-30 days')
    `;
        const avgResult = db.prepare(avgQuery).get(meterId, date);
        if (avgResult && avgResult.avgVolume > 0) {
            const increasePercent = ((volume - avgResult.avgVolume) / avgResult.avgVolume) * 100;
            if (increasePercent > 50) {
                const alertId = `a${Date.now() + 1}`;
                db.prepare(`
          INSERT INTO alerts (id, meterId, userId, type, message, status, createdAt)
          VALUES (?, ?, ?, 'overconsumption', ?, 'pending', ?)
        `).run(alertId, meterId, userId, `Usage ${increasePercent.toFixed(0)}% above average at ${volume} liters`, new Date().toISOString());
            }
        }
    }
    catch (error) {
        logger_1.logger.error('Error checking for alerts:', error);
    }
}
exports.default = router;
//# sourceMappingURL=usage.js.map