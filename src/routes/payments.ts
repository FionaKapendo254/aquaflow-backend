import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { Payment, ApiResponse, PaginatedResponse, AuthRequest } from '../types';
import { authenticateToken, requireRole } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get all payments
router.get('/', (req: any, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const sortBy = req.query.sortBy as string || 'date';
    const sortOrder = req.query.sortOrder as string || 'desc';
    const userId = req.query.userId as string;
    const method = req.query.method as string;

    const offset = (page - 1) * limit;

    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (userId) {
      // Customers can only view their own payments
      if (req.user!.role === 'customer' && userId !== req.user!.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereConditions.push('p.userId = ?');
      params.push(userId);
    } else if (req.user!.role === 'customer') {
      // Customers can only view their own payments
      whereConditions.push('p.userId = ?');
      params.push(req.user!.id);
    }

    if (method) {
      whereConditions.push('p.method = ?');
      params.push(method);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM payments p ${whereClause}`;
    const countResult = db.prepare(countQuery).get(...params) as { total: number };
    const total = countResult.total;

    // Get payments with bill and user info
    const query = `
      SELECT p.*, b.periodStart, b.periodEnd, u.name as userName, u.email as userEmail
      FROM payments p
      JOIN bills b ON p.billId = b.id
      JOIN users u ON p.userId = u.id
      ${whereClause}
      ORDER BY p.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    const payments = db.prepare(query).all(...params, limit, offset) as (Payment & { 
      periodStart: string; 
      periodEnd: string;
      userName: string; 
      userEmail: string 
    })[];

    const response: PaginatedResponse<any> = {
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
  } catch (error) {
    logger.error('Get payments error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch payments'
    });
  }
});

// Get payment by ID
router.get('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const payment = db.prepare(`
      SELECT p.*, b.periodStart, b.periodEnd, u.name as userName, u.email as userEmail
      FROM payments p
      JOIN bills b ON p.billId = b.id
      JOIN users u ON p.userId = u.id
      WHERE p.id = ?
    `).get(id) as (Payment & { 
      periodStart: string; 
      periodEnd: string;
      userName: string; 
      userEmail: string 
    }) | undefined;

    if (!payment) {
      return res.status(404).json({
        success: false,
        error: 'Payment not found'
      });
    }

    // Check permissions: customers can only view their own payments
    if (req.user!.role === 'customer' && payment.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    return res.json({
      success: true,
      data: payment
    });
  } catch (error) {
    logger.error('Get payment error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch payment'
    });
  }
});

// Create payment (simulate payment processing)
router.post('/', (req: any, res: Response) => {
  try {
    const { billId, amount, method } = req.body;

    // Validation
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

    const db = getDatabase();

    // Check if bill exists and get user info
    const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId) as any;
    if (!bill) {
      return res.status(400).json({
        success: false,
        error: 'Bill not found'
      });
    }

    // Check permissions: customers can only pay their own bills
    if (req.user!.role === 'customer' && bill.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Check if payment amount matches bill amount
    if (amount !== bill.amount) {
      return res.status(400).json({
        success: false,
        error: 'Payment amount must match bill amount'
      });
    }

    // Check if bill is already paid
    if (bill.status === 'paid') {
      return res.status(400).json({
        success: false,
        error: 'Bill is already paid'
      });
    }

    // Generate payment reference
    const generateReference = (method: string) => {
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

    // Simulate payment processing delay
    setTimeout(() => {
      try {
        // Insert payment
        db.prepare(`
          INSERT INTO payments (id, billId, userId, amount, method, reference, date)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          paymentId,
          billId,
          bill.userId,
          amount,
          method,
          reference,
          new Date().toISOString()
        );

        // Update bill status to paid
        db.prepare('UPDATE bills SET status = ? WHERE id = ?').run('paid', billId);

        logger.info(`Payment processed: ${paymentId} for bill ${billId} by ${req.user!.email}`);
      } catch (error) {
        logger.error('Payment processing error:', error);
      }
    }, 2000); // 2 second delay to simulate processing

    logger.info(`Payment initiated: ${paymentId} for bill ${billId} by ${req.user!.email}`);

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
  } catch (error) {
    logger.error('Create payment error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to create payment'
    });
  }
});

// Get payment status
router.get('/:id/status', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const payment = db.prepare(`
      SELECT p.*, b.status as billStatus
      FROM payments p
      JOIN bills b ON p.billId = b.id
      WHERE p.id = ?
    `).get(id) as (Payment & { billStatus: string }) | undefined;

    if (!payment) {
      return res.status(404).json({
        success: false,
        error: 'Payment not found'
      });
    }

    // Check permissions: customers can only check their own payments
    if (req.user!.role === 'customer' && payment.userId !== req.user!.id) {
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
  } catch (error) {
    logger.error('Get payment status error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch payment status'
    });
  }
});

export default router;
