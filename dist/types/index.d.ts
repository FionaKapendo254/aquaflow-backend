export type UserRole = "admin" | "manager" | "customer";
export interface User {
    id: string;
    name: string;
    email: string;
    role: UserRole;
    phone: string;
    address: string;
    createdAt: string;
    avatar?: string;
    password?: string;
}
export interface WaterMeter {
    id: string;
    serialNumber: string;
    userId: string;
    location: string;
    installDate: string;
    status: "active" | "inactive";
    lastReading: number;
}
export interface UsageRecord {
    id: string;
    meterId: string;
    userId: string;
    date: string;
    volume: number;
    flowRate: number;
}
export interface Alert {
    id: string;
    meterId: string;
    userId: string;
    type: "leak" | "overconsumption" | "maintenance";
    message: string;
    status: "pending" | "resolved";
    createdAt: string;
    resolvedAt?: string;
}
export interface Bill {
    id: string;
    userId: string;
    periodStart: string;
    periodEnd: string;
    consumption: number;
    amount: number;
    status: "paid" | "unpaid" | "overdue";
    createdAt: string;
}
export interface Payment {
    id: string;
    billId: string;
    userId: string;
    amount: number;
    method: "mpesa" | "card" | "bank";
    reference: string;
    date: string;
}
export interface Notification {
    id: string;
    userId: string;
    title: string;
    message: string;
    type: "info" | "warning" | "success" | "error";
    read: boolean;
    createdAt: string;
}
export interface AuthRequest extends Request {
    user?: User;
    body: any;
    query: any;
    params: any;
    path: string;
}
export interface ApiResponse<T = any> {
    success: boolean;
    data?: T;
    error?: string;
    message?: string;
}
export interface PaginationParams {
    page?: number;
    limit?: number;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
}
export interface PaginatedResponse<T> extends ApiResponse<T[]> {
    pagination: {
        page: number;
        limit: number;
        total: number;
        pages: number;
    };
}
//# sourceMappingURL=index.d.ts.map