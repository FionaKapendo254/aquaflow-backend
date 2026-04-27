import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { getDatabase } from '../database/init';
import { AuthRequest, User } from '../types';
import { createError } from './errorHandler';

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

export function authenticateToken(req: AuthRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers['authorization'] as string;
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (!token) {
    res.status(401).json({ success: false, error: 'Access token required' });
    return;
  }

  jwt.verify(token, JWT_SECRET, (err: any, decoded: any) => {
    if (err) {
      res.status(403).json({ success: false, error: 'Invalid or expired token' });
      return;
    }

    req.user = decoded as User;
    next();
  });
}

export function requireRole(allowedRoles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ success: false, error: 'Insufficient permissions' });
      return;
    }

    next();
  };
}

export function requireOwnership(resourceUserIdField: string = 'userId') {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ success: false, error: 'Authentication required' });
      return;
    }

    // Admin and managers can access any resource
    if (req.user.role === 'admin' || req.user.role === 'manager') {
      next();
      return;
    }

    // For customers, check ownership
    const resourceId = req.params.id;
    if (!resourceId) {
      res.status(400).json({ success: false, error: 'Resource ID required' });
      return;
    }

    try {
      const db = getDatabase();
      const query = `SELECT ${resourceUserIdField} FROM ${getTableNameFromEndpoint(req.path)} WHERE id = ?`;
      const result = db.prepare(query).get(resourceId) as { [key: string]: string } | undefined;

      if (!result || result[resourceUserIdField] !== req.user.id) {
        res.status(403).json({ success: false, error: 'Access denied' });
        return;
      }

      next();
    } catch (error) {
      next(createError('Failed to verify resource ownership', 500));
    }
  };
}

function getTableNameFromEndpoint(path: string): string {
  if (path.includes('/meters')) return 'water_meters';
  if (path.includes('/usage')) return 'usage_records';
  if (path.includes('/alerts')) return 'alerts';
  if (path.includes('/bills')) return 'bills';
  if (path.includes('/payments')) return 'payments';
  if (path.includes('/notifications')) return 'notifications';
  return 'users';
}

export function generateToken(user: User): string {
  const { password, ...userWithoutPassword } = user;
  return jwt.sign(userWithoutPassword, JWT_SECRET, { expiresIn: '24h' });
}

export function generateRefreshToken(user: User): string {
  const { password, ...userWithoutPassword } = user;
  return jwt.sign(userWithoutPassword, JWT_SECRET, { expiresIn: '7d' });
}
