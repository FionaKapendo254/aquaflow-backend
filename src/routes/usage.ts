import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { UsageRecord, ApiResponse, PaginatedResponse, AuthRequest } from '../types';
import { authenticateToken } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get usage records
router.get('/', (req: any, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const sortBy = req.query.sortBy as string || 'date';
    const sortOrder = req.query.sortOrder as string || 'desc';
    const userId = req.query.userId as string;
    const meterId = req.query.meterId as string;
    const startDate = req.query.startDate as string;
    const endDate = req.query.endDate as string;

    const offset = (page - 1) * limit;

    const db = getDatabase();

    // Build WHERE clause
    const whereConditions = [];
    const params: any[] = [];

    if (userId) {
      // Customers can only view their own usage
      if (req.user!.role === 'customer' && userId !== req.user!.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereConditions.push('ur.userId = ?');
      params.push(userId);
    } else if (req.user!.role === 'customer') {
      // Customers can only view their own usage
      whereConditions.push('ur.userId = ?');
      params.push(req.user!.id);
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

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM usage_records ur ${whereClause}`;
    const countResult = db.prepare(countQuery).get(...params) as { total: number };
    const total = countResult.total;

    // Get usage records with meter and user info
    const query = `
      SELECT ur.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      ${whereClause}
      ORDER BY ur.${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    const records = db.prepare(query).all(...params, limit, offset) as (UsageRecord & { 
      serialNumber: string; 
      userName: string; 
      userEmail: string 
    })[];

    const response: PaginatedResponse<any> = {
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
  } catch (error) {
    logger.error('Get usage records error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch usage records'
    });
  }
});

// Get usage record by ID
router.get('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const record = db.prepare(`
      SELECT ur.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      WHERE ur.id = ?
    `).get(id) as (UsageRecord & { 
      serialNumber: string; 
      userName: string; 
      userEmail: string 
    }) | undefined;

    if (!record) {
      return res.status(404).json({
        success: false,
        error: 'Usage record not found'
      });
    }

    // Check permissions: customers can only view their own usage
    if (req.user!.role === 'customer' && record.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    res.json({
      success: true,
      data: record
    });
  } catch (error) {
    logger.error('Get usage record error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch usage record'
    });
  }
});

// Create usage record
router.post('/', (req: any, res: Response) => {
  try {
    const { meterId, date, volume, flowRate } = req.body;

    // Validation
    if (!meterId || !date || volume === undefined || flowRate === undefined) {
      return res.status(400).json({
        success: false,
        error: 'Meter ID, date, volume, and flow rate are required'
      });
    }

    const db = getDatabase();

    // Check if meter exists and get user info
    const meter = db.prepare('SELECT * FROM water_meters WHERE id = ?').get(meterId) as any;
    if (!meter) {
      return res.status(400).json({
        success: false,
        error: 'Meter not found'
      });
    }

    // Check permissions: customers can only add usage to their own meters
    if (req.user!.role === 'customer' && meter.userId !== req.user!.id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Check if usage record already exists for this meter and date
    const existingRecord = db.prepare('SELECT id FROM usage_records WHERE meterId = ? AND date = ?').get(meterId, date);
    if (existingRecord) {
      return res.status(409).json({
        success: false,
        error: 'Usage record already exists for this meter and date'
      });
    }

    const recordId = `ur-${meterId}-${Date.now()}`;

    // Insert usage record
    db.prepare(`
      INSERT INTO usage_records (id, meterId, userId, date, volume, flowRate)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      recordId,
      meterId,
      meter.userId,
      date,
      volume,
      flowRate
    );

    // Update meter's last reading
    db.prepare('UPDATE water_meters SET lastReading = ? WHERE id = ?').run(volume, meterId);

    // Get created record
    const record = db.prepare(`
      SELECT ur.*, m.serialNumber, u.name as userName, u.email as userEmail
      FROM usage_records ur
      JOIN water_meters m ON ur.meterId = m.id
      JOIN users u ON ur.userId = u.id
      WHERE ur.id = ?
    `).get(recordId) as (UsageRecord & { 
      serialNumber: string; 
      userName: string; 
      userEmail: string 
    });

    // Check for alerts (leak detection, overconsumption)
    checkForAlerts(db, meterId, meter.userId, volume, flowRate, date);

    logger.info(`Usage record created: ${recordId} by ${req.user!.email}`);

    res.status(201).json({
      success: true,
      data: record
    });
  } catch (error) {
    logger.error('Create usage record error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to create usage record'
    });
  }
});

// Get usage analytics
router.get('/analytics/summary', (req: any, res: Response) => {
  try {
    const userId = req.query.userId as string;
    const period = req.query.period as string || 'month'; // week, month, year
    const db = getDatabase();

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
    let params: any[] = [];

    if (userId) {
      // Customers can only view their own analytics
      if (req.user!.role === 'customer' && userId !== req.user!.id) {
        return res.status(403).json({
          success: false,
          error: 'Access denied'
        });
      }
      whereClause += ' AND ur.userId = ?';
      params.push(userId);
    } else if (req.user!.role === 'customer') {
      whereClause += ' AND ur.userId = ?';
      params.push(req.user!.id);
    }

    // Get daily usage summary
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

    // Get overall stats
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
    const stats = db.prepare(statsQuery).get(...params) as any;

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
  } catch (error) {
    logger.error('Get usage analytics error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch usage analytics'
    });
  }
});

// Helper function to check for alerts
function checkForAlerts(db: any, meterId: string, userId: string, volume: number, flowRate: number, date: string) {
  try {
    // Check for leak (abnormally high flow rate)
    if (flowRate > 10) { // 10 L/min threshold
      const alertId = `a${Date.now()}`;
      db.prepare(`
        INSERT INTO alerts (id, meterId, userId, type, message, status, createdAt)
        VALUES (?, ?, ?, 'leak', ?, 'pending', ?)
      `).run(
        alertId,
        meterId,
        userId,
        `High flow rate detected: ${flowRate.toFixed(2)} L/min - possible leak`,
        new Date().toISOString()
      );
    }

    // Check for overconsumption (compare with average)
    const avgQuery = `
      SELECT AVG(volume) as avgVolume 
      FROM usage_records 
      WHERE meterId = ? AND date != ? AND date >= date('now', '-30 days')
    `;
    const avgResult = db.prepare(avgQuery).get(meterId, date) as { avgVolume: number } | undefined;
    
    if (avgResult && avgResult.avgVolume > 0) {
      const increasePercent = ((volume - avgResult.avgVolume) / avgResult.avgVolume) * 100;
      if (increasePercent > 50) { // 50% increase threshold
        const alertId = `a${Date.now() + 1}`;
        db.prepare(`
          INSERT INTO alerts (id, meterId, userId, type, message, status, createdAt)
          VALUES (?, ?, ?, 'overconsumption', ?, 'pending', ?)
        `).run(
          alertId,
          meterId,
          userId,
          `Usage ${increasePercent.toFixed(0)}% above average at ${volume} liters`,
          new Date().toISOString()
        );
      }
    }
  } catch (error) {
    logger.error('Error checking for alerts:', error);
  }
}

export default router;
