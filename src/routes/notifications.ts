import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { Notification, ApiResponse, PaginatedResponse, AuthRequest } from '../types';
import { authenticateToken } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get all notifications for user
router.get('/', (req: any, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const sortBy = req.query.sortBy as string || 'createdAt';
    const sortOrder = req.query.sortOrder as string || 'desc';
    const type = req.query.type as string;
    const read = req.query.read as string;

    const offset = (page - 1) * limit;

    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = ['n.userId = ?'];
    const params: any[] = [req.user!.id];

    if (type) {
      whereConditions.push('n.type = ?');
      params.push(type);
    }

    if (read !== undefined) {
      whereConditions.push('n.read = ?');
      params.push(read === 'true' ? 1 : 0);
    }

    const whereClause = `WHERE ${whereConditions.join(' AND ')}`;

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM notifications n ${whereClause}`;
    const countResult = db.prepare(countQuery).get(...params) as { total: number };
    const total = countResult.total;

    // Get notifications
    const query = `
      SELECT n.*
      FROM notifications n
      ${whereClause}
      ORDER BY n.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    const notifications = db.prepare(query).all(...params, limit, offset) as Notification[];

    const response: PaginatedResponse<Notification> = {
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
  } catch (error) {
    logger.error('Get notifications error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch notifications'
    });
  }
});

// Get notification by ID
router.get('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const notification = db.prepare(`
      SELECT * FROM notifications WHERE id = ? AND userId = ?
    `).get(id, req.user!.id) as Notification | undefined;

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
  } catch (error) {
    logger.error('Get notification error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch notification'
    });
  }
});

// Mark notification as read
router.put('/:id/read', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    // Check if notification exists and belongs to user
    const notification = db.prepare(`
      SELECT * FROM notifications WHERE id = ? AND userId = ?
    `).get(id, req.user!.id) as Notification | undefined;

    if (!notification) {
      return res.status(404).json({
        success: false,
        error: 'Notification not found'
      });
    }

    // Update notification as read
    db.prepare(`
      UPDATE notifications SET read = 1 WHERE id = ?
    `).run(id);

    logger.info(`Notification marked as read: ${id} by ${req.user!.email}`);

    return res.json({
      success: true,
      message: 'Notification marked as read'
    });
  } catch (error) {
    logger.error('Mark notification as read error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to mark notification as read'
    });
  }
});

// Mark all notifications as read
router.put('/read-all', (req: any, res: Response) => {
  try {
    const db = getDatabase();

    // Update all unread notifications for user
    const result = db.prepare(`
      UPDATE notifications SET read = 1 WHERE userId = ? AND read = 0
    `).run(req.user!.id);

    logger.info(`All notifications marked as read for user: ${req.user!.email}, count: ${result.changes}`);

    return res.json({
      success: true,
      data: {
        markedCount: result.changes
      }
    });
  } catch (error) {
    logger.error('Mark all notifications as read error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to mark all notifications as read'
    });
  }
});

// Delete notification
router.delete('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    // Check if notification exists and belongs to user
    const notification = db.prepare(`
      SELECT * FROM notifications WHERE id = ? AND userId = ?
    `).get(id, req.user!.id) as Notification | undefined;

    if (!notification) {
      return res.status(404).json({
        success: false,
        error: 'Notification not found'
      });
    }

    // Delete notification
    db.prepare(`
      DELETE FROM notifications WHERE id = ? AND userId = ?
    `).run(id, req.user!.id);

    logger.info(`Notification deleted: ${id} by ${req.user!.email}`);

    return res.json({
      success: true,
      message: 'Notification deleted successfully'
    });
  } catch (error) {
    logger.error('Delete notification error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to delete notification'
    });
  }
});

// Get unread count
router.get('/unread/count', (req: any, res: Response) => {
  try {
    const db = getDatabase();

    const result = db.prepare(`
      SELECT COUNT(*) as count FROM notifications WHERE userId = ? AND read = 0
    `).get(req.user!.id) as { count: number };

    return res.json({
      success: true,
      data: {
        unreadCount: result.count
      }
    });
  } catch (error) {
    logger.error('Get unread count error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to get unread count'
    });
  }
});

export default router;
