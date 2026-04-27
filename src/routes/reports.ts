import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { ApiResponse, AuthRequest } from '../types';
import { authenticateToken, requireRole } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get usage reports
router.get('/usage', (req: any, res: Response) => {
  try {
    const userId = req.query.userId as string;
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;
    const groupBy = req.query.groupBy as string || 'day'; // day, week, month
    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (userId) {
      // Customers can only view their own reports
      if (req.user!.role === 'customer' && userId !== req.user!.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereConditions.push('ur.userId = ?');
      params.push(userId);
    } else if (req.user!.role === 'customer') {
      whereConditions.push('ur.userId = ?');
      params.push(req.user!.id);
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

    // Build GROUP BY clause
    let groupClause = '';
    let dateFormat = '';
    switch (groupBy) {
      case 'week':
        dateFormat = '%Y-%W';
        groupClause = `GROUP BY strftime('${dateFormat}', ur.date)`;
        break;
      case 'month':
        dateFormat = '%Y-%m';
        groupClause = `GROUP BY strftime('${dateFormat}', ur.date)`;
        break;
      default: // day
        dateFormat = '%Y-%m-%d';
        groupClause = `GROUP BY strftime('${dateFormat}', ur.date)`;
    }

    const query = `
      SELECT 
        strftime('${dateFormat}', ur.date) as period,
        SUM(ur.volume) as totalVolume,
        AVG(ur.flowRate) as avgFlowRate,
        MAX(ur.flowRate) as maxFlowRate,
        COUNT(*) as recordCount
      FROM usage_records ur
      ${whereClause}
      ${groupClause}
      ORDER BY period
    `;

    const data = db.prepare(query).all(...params);

    return res.json({
      success: true,
      data: {
        reports: data,
        groupBy,
        period: { startDate, endDate }
      }
    });
  } catch (error) {
    logger.error('Get usage reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch usage reports'
    });
  }
});

// Get revenue reports (admin/manager only)
router.get('/revenue', requireRole(['admin', 'manager']), (req: any, res: Response) => {
  try {
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;
    const groupBy = req.query.groupBy as string || 'month'; // day, week, month, year
    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (startDate) {
      whereConditions.push('p.date >= ?');
      params.push(startDate);
    }

    if (endDate) {
      whereConditions.push('p.date <= ?');
      params.push(endDate);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    // Build GROUP BY clause
    let groupClause = '';
    let dateFormat = '';
    switch (groupBy) {
      case 'day':
        dateFormat = '%Y-%m-%d';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
        break;
      case 'week':
        dateFormat = '%Y-%W';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
        break;
      case 'year':
        dateFormat = '%Y';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
        break;
      default: // month
        dateFormat = '%Y-%m';
        groupClause = `GROUP BY strftime('${dateFormat}', p.date)`;
    }

    const query = `
      SELECT 
        strftime('${dateFormat}', p.date) as period,
        COUNT(*) as transactionCount,
        SUM(p.amount) as totalRevenue,
        AVG(p.amount) as avgAmount,
        p.method
      FROM payments p
      ${whereClause}
      ${groupClause}
      ORDER BY period
    `;

    const data = db.prepare(query).all(...params);

    // Get overall stats
    const statsQuery = `
      SELECT 
        COUNT(*) as totalTransactions,
        SUM(p.amount) as totalRevenue,
        AVG(p.amount) as avgAmount
      FROM payments p
      ${whereClause}
    `;
    const stats = db.prepare(statsQuery).get(...params) as any;

    return res.json({
      success: true,
      data: {
        reports: data,
        stats: {
          totalTransactions: stats.totalTransactions || 0,
          totalRevenue: stats.totalRevenue || 0,
          avgAmount: stats.avgAmount || 0
        },
        groupBy,
        period: { startDate, endDate }
      }
    });
  } catch (error) {
    logger.error('Get revenue reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch revenue reports'
    });
  }
});

// Get alerts reports (admin/manager only)
router.get('/alerts', requireRole(['admin', 'manager']), (req: any, res: Response) => {
  try {
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;
    const type = req.query.type as string;
    const status = req.query.status as string;
    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (startDate) {
      whereConditions.push('a.createdAt >= ?');
      params.push(startDate);
    }

    if (endDate) {
      whereConditions.push('a.createdAt <= ?');
      params.push(endDate);
    }

    if (type) {
      whereConditions.push('a.type = ?');
      params.push(type);
    }

    if (status) {
      whereConditions.push('a.status = ?');
      params.push(status);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    const query = `
      SELECT 
        a.type,
        a.status,
        COUNT(*) as count,
        strftime('%Y-%m', a.createdAt) as month
      FROM alerts a
      ${whereClause}
      GROUP BY a.type, a.status, strftime('%Y-%m', a.createdAt)
      ORDER BY month DESC, a.type, a.status
    `;

    const data = db.prepare(query).all(...params);

    // Get overall stats
    const statsQuery = `
      SELECT 
        COUNT(*) as totalAlerts,
        COUNT(CASE WHEN a.status = 'pending' THEN 1 END) as pendingAlerts,
        COUNT(CASE WHEN a.status = 'resolved' THEN 1 END) as resolvedAlerts
      FROM alerts a
      ${whereClause}
    `;
    const stats = db.prepare(statsQuery).get(...params) as any;

    return res.json({
      success: true,
      data: {
        reports: data,
        stats: {
          totalAlerts: stats.totalAlerts || 0,
          pendingAlerts: stats.pendingAlerts || 0,
          resolvedAlerts: stats.resolvedAlerts || 0
        },
        period: { startDate, endDate }
      }
    });
  } catch (error) {
    logger.error('Get alerts reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch alerts reports'
    });
  }
});

// Get user summary reports (admin/manager only)
router.get('/users', requireRole(['admin', 'manager']), (req: any, res: Response) => {
  try {
    const role = req.query.role as string;
    const db = getDatabase();

    // Build WHERE clause
    const whereClause = role ? 'WHERE u.role = ?' : '';
    const params = role ? [role] : [];

    const query = `
      SELECT 
        u.role,
        COUNT(*) as userCount,
        MIN(u.createdAt) as earliestJoin,
        MAX(u.createdAt) as latestJoin
      FROM users u
      ${whereClause}
      GROUP BY u.role
      ORDER BY u.role
    `;

    const data = db.prepare(query).all(...params);

    // Get overall stats
    const statsQuery = 'SELECT COUNT(*) as totalUsers FROM users';
    const stats = db.prepare(statsQuery).get() as { totalUsers: number };

    return res.json({
      success: true,
      data: {
        reports: data,
        stats: {
          totalUsers: stats.totalUsers || 0
        }
      }
    });
  } catch (error) {
    logger.error('Get user reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to fetch user reports'
    });
  }
});

// Export reports to CSV (admin/manager only)
router.get('/export/:type', requireRole(['admin', 'manager']), (req: any, res: Response) => {
  try {
    const { type } = req.params;
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;
    const db = getDatabase();

    let csv = '';
    let filename = '';

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (startDate) {
      whereConditions.push('date >= ?');
      params.push(startDate);
    }

    if (endDate) {
      whereConditions.push('date <= ?');
      params.push(endDate);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    switch (type) {
      case 'usage':
        filename = `usage-report-${new Date().toISOString().split('T')[0]}.csv`;
        csv = 'Period,User ID,User Name,Meter ID,Volume (L),Flow Rate (L/min)\n';
        
        const usageQuery = `
          SELECT 
            ur.date as period,
            ur.userId,
            u.name as userName,
            ur.meterId,
            ur.volume,
            ur.flowRate
          FROM usage_records ur
          JOIN users u ON ur.userId = u.id
          ${whereClause.replace('date', 'ur.date')}
          ORDER BY ur.date
        `;
        const usageData = db.prepare(usageQuery).all(...params);
        
        usageData.forEach((row: any) => {
          csv += `${row.period},${row.userId},"${row.userName}",${row.meterId},${row.volume},${row.flowRate}\n`;
        });
        break;

      case 'payments':
        filename = `payments-report-${new Date().toISOString().split('T')[0]}.csv`;
        csv = 'Date,User ID,User Name,Bill ID,Amount,Method,Reference\n';
        
        const paymentsQuery = `
          SELECT 
            p.date,
            p.userId,
            u.name as userName,
            p.billId,
            p.amount,
            p.method,
            p.reference
          FROM payments p
          JOIN users u ON p.userId = u.id
          ${whereClause.replace('date', 'p.date')}
          ORDER BY p.date
        `;
        const paymentsData = db.prepare(paymentsQuery).all(...params);
        
        paymentsData.forEach((row: any) => {
          csv += `${row.date},${row.userId},"${row.userName}",${row.billId},${row.amount},${row.method},${row.reference}\n`;
        });
        break;

      default:
        return res.status(400).json({
          success: false,
          error: 'Invalid report type. Must be usage or payments'
        });
    }

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    logger.error('Export reports error:', error);
    return res.status(500).json({
      success: false,
      error: 'Failed to export reports'
    });
  }
});

export default router;
