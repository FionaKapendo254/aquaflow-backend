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
        const type = req.query.type;
        const read = req.query.read;
        const offset = (page - 1) * limit;
        const db = (0, init_1.getDatabase)();
        const whereConditions = ['n.userId = ?'];
        const params = [req.user.id];
        if (type) {
            whereConditions.push('n.type = ?');
            params.push(type);
        }
        if (read !== undefined) {
            whereConditions.push('n.read = ?');
            params.push(read === 'true' ? 1 : 0);
        }
        const whereClause = `WHERE ${whereConditions.join(' AND ')}`;
        const countQuery = `SELECT COUNT(*) as total FROM notifications n ${whereClause}`;
        const countResult = db.prepare(countQuery).get(...params);
        const total = countResult.total;
        const query = `
      SELECT n.*
      FROM notifications n
      ${whereClause}
      ORDER BY n.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
        const notifications = db.prepare(query).all(...params, limit, offset);
        const response = {
            success: true,
            data: notifications,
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
        logger_1.logger.error('Get notifications error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch notifications'
        });
    }
});
router.get('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const notification = db.prepare(`
      SELECT * FROM notifications WHERE id = ? AND userId = ?
    `).get(id, req.user.id);
        if (!notification) {
            return res.status(404).json({
                success: false,
                error: 'Notification not found'
            });
        }
        return res.json({
            success: true,
            data: notification
        });
    }
    catch (error) {
        logger_1.logger.error('Get notification error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to fetch notification'
        });
    }
});
router.put('/:id/read', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const notification = db.prepare(`
      SELECT * FROM notifications WHERE id = ? AND userId = ?
    `).get(id, req.user.id);
        if (!notification) {
            return res.status(404).json({
                success: false,
                error: 'Notification not found'
            });
        }
        db.prepare(`
      UPDATE notifications SET read = 1 WHERE id = ?
    `).run(id);
        logger_1.logger.info(`Notification marked as read: ${id} by ${req.user.email}`);
        return res.json({
            success: true,
            message: 'Notification marked as read'
        });
    }
    catch (error) {
        logger_1.logger.error('Mark notification as read error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to mark notification as read'
        });
    }
});
router.put('/read-all', (req, res) => {
    try {
        const db = (0, init_1.getDatabase)();
        const result = db.prepare(`
      UPDATE notifications SET read = 1 WHERE userId = ? AND read = 0
    `).run(req.user.id);
        logger_1.logger.info(`All notifications marked as read for user: ${req.user.email}, count: ${result.changes}`);
        return res.json({
            success: true,
            data: {
                markedCount: result.changes
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Mark all notifications as read error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to mark all notifications as read'
        });
    }
});
router.delete('/:id', (req, res) => {
    try {
        const { id } = req.params;
        const db = (0, init_1.getDatabase)();
        const notification = db.prepare(`
      SELECT * FROM notifications WHERE id = ? AND userId = ?
    `).get(id, req.user.id);
        if (!notification) {
            return res.status(404).json({
                success: false,
                error: 'Notification not found'
            });
        }
        db.prepare(`
      DELETE FROM notifications WHERE id = ? AND userId = ?
    `).run(id, req.user.id);
        logger_1.logger.info(`Notification deleted: ${id} by ${req.user.email}`);
        return res.json({
            success: true,
            message: 'Notification deleted successfully'
        });
    }
    catch (error) {
        logger_1.logger.error('Delete notification error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to delete notification'
        });
    }
});
router.get('/unread/count', (req, res) => {
    try {
        const db = (0, init_1.getDatabase)();
        const result = db.prepare(`
      SELECT COUNT(*) as count FROM notifications WHERE userId = ? AND read = 0
    `).get(req.user.id);
        return res.json({
            success: true,
            data: {
                unreadCount: result.count
            }
        });
    }
    catch (error) {
        logger_1.logger.error('Get unread count error:', error);
        return res.status(500).json({
            success: false,
            error: 'Failed to get unread count'
        });
    }
});
exports.default = router;
//# sourceMappingURL=notifications.js.map