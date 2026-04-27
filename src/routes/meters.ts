import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { WaterMeter, ApiResponse, PaginatedResponse, AuthRequest } from '../types';
import { authenticateToken, requireRole } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get all meters
router.get('/', (req: AuthRequest, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const sortBy = req.query.sortBy as string || 'createdAt';
    const sortOrder = req.query.sortOrder as string || 'desc';
    const status = req.query.status as string;
    const userId = req.query.userId as string;

    const offset = (page - 1) * limit;

    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (status) {
      whereConditions.push('status = ?');
      params.push(status);
    }

    if (userId) {
      // Customers can only view their own meters
      if (req.user!.role === 'customer' && userId !== req.user!.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereConditions.push('userId = ?');
      params.push(userId);
    } else if (req.user!.role === 'customer') {
      // Customers can only view their own meters
      whereConditions.push('userId = ?');
      params.push(req.user!.id);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM water_meters ${whereClause}`;
    const countResult = db.prepare(countQuery).get(...params) as { total: number };
    const total = countResult.total;

    // Get meters with user info
    const query = `
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      ${whereClause}
      ORDER BY m.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    const meters = db.prepare(query).all(...params, limit, offset) as (WaterMeter & { userName: string; userEmail: string })[];

    const response: PaginatedResponse<any> = {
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
  } catch (error) {
    logger.error('Get meters error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch meters'
    });
  }
});

// Get meter by ID
router.get('/:id', (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const meter = db.prepare(`
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      WHERE m.id = ?
    `).get(id) as (WaterMeter & { userName: string; userEmail: string }) | undefined;

    if (!meter) {
      return res.status(404).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Check permissions: customers can only view their own meters
    if (req.user!.role === 'customer' && meter.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    res.json({
      success: true,
      data: meter
    });
  } catch (error) {
    logger.error('Get meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch meter'
    });
  }
});

// Create new meter (admin/manager only)
router.post('/', requireRole(['admin', 'manager']), (req: AuthRequest, res: Response) => {
  try {
    const { serialNumber, userId, location, installDate, status = 'active', lastReading = 0 } = req.body;

    // Validation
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

    const db = getDatabase();

    // Check if user exists
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(400).json({
        success: false,
        error: 'User not found'
      });
    }

    // Check if serial number already exists
    const existingMeter = db.prepare('SELECT id FROM water_meters WHERE serialNumber = ?').get(serialNumber);
    if (existingMeter) {
      return res.status(409).json({
        success: false,
        error: 'Serial number already exists'
      });
    }

    const meterId = `m${Date.now()}`;

    // Insert meter
    db.prepare(`
      INSERT INTO water_meters (id, serialNumber, userId, location, installDate, status, lastReading)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      meterId,
      serialNumber,
      userId,
      location,
      installDate,
      status,
      lastReading
    );

    // Get created meter
    const meter = db.prepare(`
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      WHERE m.id = ?
    `).get(meterId) as (WaterMeter & { userName: string; userEmail: string });

    logger.info(`New meter created: ${meterId} by ${req.user!.email}`);

    res.status(201).json({
      success: true,
      data: meter
    });
  } catch (error) {
    logger.error('Create meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create meter'
    });
  }
});

// Update meter
router.put('/:id', (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { serialNumber, userId, location, installDate, status, lastReading } = req.body;
    const db = getDatabase();

    // Check if meter exists
    const existingMeter = db.prepare('SELECT * FROM water_meters WHERE id = ?').get(id) as WaterMeter | undefined;
    if (!existingMeter) {
      return res.status(404).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Check permissions: customers can only update their own meters
    if (req.user!.role === 'customer' && existingMeter.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Build update query
    const updateFields = [];
    const updateValues = [];

    if (serialNumber !== undefined) {
      // Check if serial number is already taken by another meter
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
      // Only admin/manager can change user assignment
      if (req.user!.role === 'customer') {
        return res.status(403).json({
          success: false,
          error: 'Cannot change meter assignment'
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

    // Get updated meter
    const updatedMeter = db.prepare(`
      SELECT m.*, u.name as userName, u.email as userEmail
      FROM water_meters m
      JOIN users u ON m.userId = u.id
      WHERE m.id = ?
    `).get(id) as (WaterMeter & { userName: string; userEmail: string });

    logger.info(`Meter updated: ${id} by ${req.user!.email}`);

    res.json({
      success: true,
      data: updatedMeter
    });
  } catch (error) {
    logger.error('Update meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update meter'
    });
  }
});

// Delete meter (admin/manager only)
router.delete('/:id', requireRole(['admin', 'manager']), (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    // Check if meter exists
    const meter = db.prepare('SELECT id, serialNumber FROM water_meters WHERE id = ?').get(id) as WaterMeter | undefined;
    if (!meter) {
      return res.status(404).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Delete meter (cascade will handle related records)
    db.prepare('DELETE FROM water_meters WHERE id = ?').run(id);

    logger.info(`Meter deleted: ${id} by ${req.user!.email}`);

    res.json({
      success: true,
      message: 'Meter deleted successfully'
    });
  } catch (error) {
    logger.error('Delete meter error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete meter'
    });
  }
});

export default router;
