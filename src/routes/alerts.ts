import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { Alert, ApiResponse, PaginatedResponse, AuthRequest } from '../types';
import { authenticateToken, requireRole } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get all alerts
router.get('/', (req: any, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const sortBy = req.query.sortBy as string || 'createdAt';
    const sortOrder = req.query.sortOrder as string || 'desc';
    const status = req.query.status as string;
    const type = req.query.type as string;
    const userId = req.query.userId as string;

    const offset = (page - 1) * limit;

    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (userId) {
      // Customers can only view their own alerts
      if (req.user!.role === 'customer' && userId !== req.user!.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereConditions.push('a.userId = ?');
      params.push(userId);
    } else if (req.user!.role === 'customer') {
      // Customers can only view their own alerts
      whereConditions.push('a.userId = ?');
      params.push(req.user!.id);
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

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM alerts a ${whereClause}`;
    const countResult = db.prepare(countQuery).get(...params) as { total: number };
    const total = countResult.total;

    // Get alerts with meter and user info
    const query = `
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      ${whereClause}
      ORDER BY a.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    const alerts = db.prepare(query).all(...params, limit, offset) as (Alert & { 
      serialNumber: string; 
      userName: string; 
      userEmail: string 
    })[];

    const response: PaginatedResponse<any> = {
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
  } catch (error) {
    logger.error('Get alerts error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch alerts'
    });
  }
});

// Get alert by ID
router.get('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const alert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      WHERE a.id = ?
    `).get(id) as (Alert & { 
      serialNumber: string; 
      userName: string; 
      userEmail: string 
    }) | undefined;

    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    // Check permissions: customers can only view their own alerts
    if (req.user!.role === 'customer' && alert.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    return res.json({
      success: true,
      data: alert
    });
  } catch (error) {
    logger.error('Get alert error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch alert'
    });
  }
});

// Create alert (admin/manager only)
router.post('/', requireRole(['admin', 'manager']), (req: any, res: Response) => {
  try {
    const { meterId, userId, type, message, status = 'pending' } = req.body;

    // Validation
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

    const db = getDatabase();

    // Check if meter exists
    const meter = db.prepare('SELECT id FROM water_meters WHERE id = ?').get(meterId);
    if (!meter) {
      return res.status(400).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Check if user exists
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(400).json({
        success: false,
        error: 'User not found'
      });
    }

    const alertId = `a${Date.now()}`;

    // Insert alert
    db.prepare(`
      INSERT INTO alerts (id, meterId, userId, type, message, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      alertId,
      meterId,
      userId,
      type,
      message,
      status,
      new Date().toISOString()
    );

    // Get created alert
    const alert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      WHERE a.id = ?
    `).get(alertId) as (Alert & { 
      serialNumber: string; 
      userName: string; 
      userEmail: string 
    });

    logger.info(`Alert created: ${alertId} by ${req.user!.email}`);

    return res.status(201).json({
      success: true,
      data: alert
    });
  } catch (error) {
    logger.error('Create alert error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to create alert'
    });
  }
});

// Update alert (resolve/unresolve)
router.put('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const { status, resolvedAt } = req.body;
    const db = getDatabase();

    // Check if alert exists
    const existingAlert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) as Alert | undefined;
    if (!existingAlert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    // Check permissions: customers can only update their own alerts
    if (req.user!.role === 'customer' && existingAlert.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Build update query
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
      
      // Auto-set resolvedAt when status changes to resolved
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

    // Get updated alert
    const updatedAlert = db.prepare(`
      SELECT a.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM alerts a
      JOIN water_meters m ON a.meterId = m.id
      JOIN users u ON a.userId = u.id
      WHERE a.id = ?
    `).get(id) as (Alert & { 
      serialNumber: string; 
      userName: string; 
      userEmail: string 
    });

    logger.info(`Alert updated: ${id} by ${req.user!.email}`);

    return res.json({
      success: true,
      data: updatedAlert
    });
  } catch (error) {
    logger.error('Update alert error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to update alert'
    });
  }
});

// Delete alert (admin/manager only)
router.delete('/:id', requireRole(['admin', 'manager']), (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    // Check if alert exists
    const alert = db.prepare('SELECT id, type FROM alerts WHERE id = ?').get(id) as Alert | undefined;
    if (!alert) {
      return res.status(404).json({
        success: false,
        error: 'Alert not found'
      });
    }

    // Delete alert
    db.prepare('DELETE FROM alerts WHERE id = ?').run(id);

    logger.info(`Alert deleted: ${id} by ${req.user!.email}`);

    return res.json({
      success: true,
      message: 'Alert deleted successfully'
    });
  } catch (error) {
    logger.error('Delete alert error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to delete alert'
    });
  }
});

export default router;
