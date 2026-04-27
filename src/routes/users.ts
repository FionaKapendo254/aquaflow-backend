import { Router, Response } from 'express';
import { getDatabase } from '../database/init';
import { User, ApiResponse, PaginatedResponse, AuthRequest } from '../types';
import { authenticateToken, requireRole } from '../middleware/auth';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Get all users (admin/manager only)
router.get('/', (req: any, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const sortBy = req.query.sortBy as string || 'createdAt';
    const sortOrder = req.query.sortOrder as string || 'desc';
    const search = req.query.search as string || '';

    const offset = (page - 1) * limit;

    const db = getDatabase();

    // Build WHERE clause for search
    let whereClause = '';
    let searchParams: any[] = [];
    if (search) {
      whereClause = 'WHERE name LIKE ? OR email LIKE ? OR phone LIKE ?';
      searchParams = [`%${search}%`, `%${search}%`, `%${search}%`];
    }

    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM users ${whereClause}`;
    const countResult = db.prepare(countQuery).get(...searchParams) as { total: number };
    const total = countResult.total;

    // Get users
    const query = `
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users 
      ${whereClause}
      ORDER BY ${sortBy} ${sortOrder}
      LIMIT ? OFFSET ?
    `;
    const users = db.prepare(query).all(...searchParams, limit, offset) as User[];

    const response: PaginatedResponse<User> = {
      success: true,
      data: users,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    };

    res.json(response);
  } catch (error) {
    logger.error('Get users error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch users'
    });
  }
});

// Get user by ID
router.get('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    const user = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(id) as User | undefined;

    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    // Check permissions: users can only view their own profile unless admin/manager
    if (req.user!.role !== 'admin' && req.user!.role !== 'manager' && req.user!.id !== id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    res.json({
      success: true,
      data: user
    });
  } catch (error) {
    logger.error('Get user error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to fetch user'
    });
  }
});

// Update user
router.put('/:id', (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const { name, email, phone, address, role, avatar } = req.body;
    const db = getDatabase();

    // Check if user exists
    const existingUser = db.prepare('SELECT id, role FROM users WHERE id = ?').get(id) as User | undefined;
    if (!existingUser) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    // Check permissions
    if (req.user!.role !== 'admin' && req.user!.id !== id) {
      return res.status(403).json({
        success: false,
        error: 'Access denied'
      });
    }

    // Only admins can change roles
    if (role && req.user!.role !== 'admin') {
      return res.status(403).json({
        success: false,
        error: 'Only admins can change user roles'
      });
    }

    // Check if email is being changed and if it's already taken
    if (email && email !== existingUser.email) {
      const emailCheck = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, id);
      if (emailCheck) {
        return res.status(409).json({
          success: false,
          error: 'Email already exists'
        });
      }
    }

    // Build update query
    const updateFields = [];
    const updateValues = [];

    if (name !== undefined) {
      updateFields.push('name = ?');
      updateValues.push(name);
    }
    if (email !== undefined) {
      updateFields.push('email = ?');
      updateValues.push(email);
    }
    if (phone !== undefined) {
      updateFields.push('phone = ?');
      updateValues.push(phone);
    }
    if (address !== undefined) {
      updateFields.push('address = ?');
      updateValues.push(address);
    }
    if (role !== undefined && req.user!.role === 'admin') {
      updateFields.push('role = ?');
      updateValues.push(role);
    }
    if (avatar !== undefined) {
      updateFields.push('avatar = ?');
      updateValues.push(avatar);
    }

    if (updateFields.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No fields to update'
      });
    }

    updateValues.push(id);

    const query = `UPDATE users SET ${updateFields.join(', ')} WHERE id = ?`;
    db.prepare(query).run(...updateValues);

    // Get updated user
    const updatedUser = db.prepare(`
      SELECT id, name, email, role, phone, address, createdAt, avatar
      FROM users WHERE id = ?
    `).get(id) as User;

    logger.info(`User updated: ${id} by ${req.user!.email}`);

    res.json({
      success: true,
      data: updatedUser
    });
  } catch (error) {
    logger.error('Update user error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to update user'
    });
  }
});

// Delete user (admin only)
router.delete('/:id', requireRole(['admin']), (req: any, res: Response) => {
  try {
    const { id } = req.params;
    const db = getDatabase();

    // Check if user exists
    const user = db.prepare('SELECT id, name FROM users WHERE id = ?').get(id) as User | undefined;
    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'User not found'
      });
    }

    // Prevent self-deletion
    if (req.user!.id === id) {
      return res.status(400).json({
        success: false,
        error: 'Cannot delete your own account'
      });
    }

    // Delete user (cascade will handle related records)
    db.prepare('DELETE FROM users WHERE id = ?').run(id);

    logger.info(`User deleted: ${id} by ${req.user!.email}`);

    res.json({
      success: true,
      message: 'User deleted successfully'
    });
  } catch (error) {
    logger.error('Delete user error:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to delete user'
    });
  }
});

export default router;
