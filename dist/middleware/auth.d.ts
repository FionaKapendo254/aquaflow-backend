import { Response, NextFunction } from 'express';
import { AuthRequest, User } from '../types';
export declare function authenticateToken(req: AuthRequest, res: Response, next: NextFunction): void;
export declare function requireRole(allowedRoles: string[]): (req: AuthRequest, res: Response, next: NextFunction) => void;
export declare function requireOwnership(resourceUserIdField?: string): (req: AuthRequest, res: Response, next: NextFunction) => void;
export declare function generateToken(user: User): string;
export declare function generateRefreshToken(user: User): string;
//# sourceMappingURL=auth.d.ts.map