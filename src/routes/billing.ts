import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { Bill, ApiResponse, PaginatedResponse, AuthRequest } from '../types';
import { authenticateToken, requireRole } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get all bills
router.get('/', (req: any, res: Response) => {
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

    if (userId) {
      // Customers can only view their own bills
      if (req.user!.role === 'customer' && userId !== req.user!.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereConditions.push('b.userId = ?');
      params.push(userId);
    } else if (req.user!.role === 'customer') {
      // Customers can only view their own bills
      whereConditions.push('b.userId = ?');
      params.push(req.user!.id);
    }

    if (status) {
      whereConditions.push('b.status = ?');
      params.push(status);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM bills b ${whereClause}`;
    const countResult = db.prepare(countQuery).get(...params) as { total: number };
    const total = countResult.total;

    // Get bills with user info
    const query = `
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      ${whereClause}
      ORDER BY b.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    const bills = db.prepare(query).all(...params, limit, offset) as (Bill & { 
      userName: string; 
      userEmail: string 
    })[];

    const response: PaginatedResponse<any> = {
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
  } catch (error) {
    logger.error('Get bills error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch bills'
    });
  }
});

// Get bill by ID
router.get('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const bill = db.prepare(`
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      WHERE b.id = ?
    `).get(id) as (Bill & { 
      userName: string; 
      userEmail: string 
    }) | undefined;

    if (!bill) {
      return res.status(404).json({
        success: false,
        error: 'Bill not found'
      });
    }

    // Check permissions: customers can only view their own bills
    if (req.user!.role === 'customer' && bill.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    return res.json({
      success: true,
      data: bill
    });
  } catch (error) {
    logger.error('Get bill error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch bill'
    });
  }
});

// Create bill (admin/manager only)
router.post('/', requireRole(['admin', 'manager']), (req: any, res: Response) => {
  try {
    const { userId, periodStart, periodEnd, consumption, amount, status = 'unpaid' } = req.body;

    // Validation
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

    const db = getDatabase();

    // Check if user exists
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) {
      return res.status(400).json({
        success: false,
        error: 'User not found'
      });
    }

    const billId = `b${Date.now()}`;

    // Insert bill
    db.prepare(`
      INSERT INTO bills (id, userId, periodStart, periodEnd, consumption, amount, status, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      billId,
      userId,
      periodStart,
      periodEnd,
      consumption,
      amount,
      status,
      new Date().toISOString()
    );

    // Get created bill
    const bill = db.prepare(`
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      WHERE b.id = ?
    `).get(billId) as (Bill & { 
      userName: string; 
      userEmail: string 
    });

    logger.info(`Bill created: ${billId} by ${req.user!.email}`);

    return res.status(201).json({
      success: true,
      data: bill
    });
  } catch (error) {
    logger.error('Create bill error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to create bill'
    });
  }
});

// Update bill
router.put('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const { status, amount, consumption, periodStart, periodEnd } = req.body;
    const db = getDatabase();

    // Check if bill exists
    const existingBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id) as Bill | undefined;
    if (!existingBill) {
      return res.status(404).json({
        success: false,
        error: 'Bill not found'
      });
    }

    // Check permissions: customers can only update their own bills (limited fields)
    if (req.user!.role === 'customer' && existingBill.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Build update query
    const updateFields = [];
    const updateValues = [];

    if (status !== undefined) {
      if (!['paid', 'unpaid', 'overdue'].includes(status)) {
        return res.status(400).json({
          success: false,
          error: 'Status must be paid, unpaid, or overdue'
        });
      }
      // Only admin/manager can change status
      if (req.user!.role === 'customer') {
        return res.status(403).json({
          success: false,
          error: 'Cannot change bill status'
        });
      }
      updateFields.push('status = ?');
      updateValues.push(status);
    }

    if (amount !== undefined) {
      // Only admin/manager can change amount
      if (req.user!.role === 'customer') {
        return res.status(403).json({
          success: false,
          error: 'Cannot change bill amount'
        });
      }
      updateFields.push('amount = ?');
      updateValues.push(amount);
    }

    if (consumption !== undefined) {
      // Only admin/manager can change consumption
      if (req.user!.role === 'customer') {
        return res.status(403).json({
          success: false,
          error: 'Cannot change bill consumption'
        });
      }
      updateFields.push('consumption = ?');
      updateValues.push(consumption);
    }

    if (periodStart !== undefined) {
      // Only admin/manager can change period
      if (req.user!.role === 'customer') {
        return res.status(403).json({
          success: false,
          error: 'Cannot change billing period'
        });
      }
      updateFields.push('periodStart = ?');
      updateValues.push(periodStart);
    }

    if (periodEnd !== undefined) {
      // Only admin/manager can change period
      if (req.user!.role === 'customer') {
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

    // Get updated bill
    const updatedBill = db.prepare(`
      SELECT b.*, u.name as userName, u.email as userEmail
      FROM bills b
      JOIN users u ON b.userId = u.id
      WHERE b.id = ?
    `).get(id) as (Bill & { 
      userName: string; 
      userEmail: string 
    });

    logger.info(`Bill updated: ${id} by ${req.user!.email}`);

    return res.json({
      success: true,
      data: updatedBill
    });
  } catch (error) {
    logger.error('Update bill error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to update bill'
    });
  }
});

// Delete bill (admin only)
router.delete('/:id', requireRole(['admin']), (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    // Check if bill exists
    const bill = db.prepare('SELECT id, amount FROM bills WHERE id = ?').get(id) as Bill | undefined;
    if (!bill) {
      return res.status(404).json({
        success: false,
        error: 'Bill not found'
      });
    }

    // Delete bill (cascade will handle related payments)
    db.prepare('DELETE FROM bills WHERE id = ?').run(id);

    logger.info(`Bill deleted: ${id} by ${req.user!.email}`);

    return res.json({
      success: true,
      message: 'Bill deleted successfully'
    });
  } catch (error) {
    logger.error('Delete bill error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to delete bill'
    });
  }
});

// Generate bills for all users (admin only)
router.post('/generate', requireRole(['admin']), (req: any, res: Response) => {
  try {
    const { periodStart, periodEnd, ratePerLiter = 0.5 } = req.body;

    if (!periodStart || !periodEnd) {
      return res.status(400).json({
        success: false,
        error: 'Period start and end dates are required'
      });
    }

    const db = getDatabase();

    // Get all customers
    const customers = db.prepare('SELECT id FROM users WHERE role = ?').all('customer') as { id: string }[];

    let generatedCount = 0;

    for (const customer of customers) {
      // Calculate total consumption for the period
      const consumptionResult = db.prepare(`
        SELECT SUM(ur.volume) as totalConsumption
        FROM usage_records ur
        JOIN water_meters m ON ur.meterId = m.id
        WHERE ur.userId = ? AND ur.date >= ? AND ur.date <= ?
      `).get(customer.id, periodStart, periodEnd) as { totalConsumption: number } | undefined;

      const consumption = consumptionResult?.totalConsumption || 0;
      
      if (consumption > 0) {
        const amount = Math.round(consumption * ratePerLiter);
        const billId = `b${Date.now()}-${customer.id}`;

        // Check if bill already exists for this period
        const existingBill = db.prepare(`
          SELECT id FROM bills 
          WHERE userId = ? AND periodStart = ? AND periodEnd = ?
        `).get(customer.id, periodStart, periodEnd);

        if (!existingBill) {
          db.prepare(`
            INSERT INTO bills (id, userId, periodStart, periodEnd, consumption, amount, status, createdAt)
            VALUES (?, ?, ?, ?, ?, ?, 'unpaid', ?)
          `).run(
            billId,
            customer.id,
            periodStart,
            periodEnd,
            consumption,
            amount,
            new Date().toISOString()
          );

          generatedCount++;
        }
      }
    }

    logger.info(`Generated ${generatedCount} bills by ${req.user!.email}`);

    return res.json({
      success: true,
      data: {
        generatedCount,
        periodStart,
        periodEnd,
        ratePerLiter
      }
    });
  } catch (error) {
    logger.error('Generate bills error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to generate bills'
    });
  }
});

export default router;
