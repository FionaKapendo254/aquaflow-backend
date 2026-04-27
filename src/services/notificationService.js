const Database = require('better-sqlite3');
const path = require('path');

class NotificationService {
  constructor() {
    const dbPath = path.join(__dirname, '..', '..', 'database.sqlite');
    this.db = new Database(dbPath);
  }

  // Create notification for specific user or all users of a role
  createNotification(title, message, type = 'info', userId = null, role = null, metadata = {}) {
    try {
      const notificationId = `notif${Date.now()}`;
      const createdAt = new Date().toISOString();

      // If userId is specified, create for specific user
      if (userId) {
        this.db.prepare(`
          INSERT INTO notifications (id, userId, title, message, type, read, createdAt, metadata)
          VALUES (?, ?, ?, ?, ?, false, ?, ?)
        `).run(notificationId, userId, title, message, type, createdAt, JSON.stringify(metadata));
        
        console.log(`📬 Notification created for user ${userId}: ${title}`);
        return notificationId;
      }

      // If role is specified, create for all users of that role
      if (role) {
        const users = this.db.prepare('SELECT id FROM users WHERE role = ?').all(role);
        users.forEach(user => {
          const userNotificationId = `notif${Date.now()}_${user.id}`;
          this.db.prepare(`
            INSERT INTO notifications (id, userId, title, message, type, read, createdAt, metadata)
            VALUES (?, ?, ?, ?, ?, false, ?, ?)
          `).run(userNotificationId, user.id, title, message, type, createdAt, JSON.stringify(metadata));
        });
        
        console.log(`📬 Notification created for ${users.length} ${role} users: ${title}`);
        return notificationId;
      }

      // If no specific target, create for all users
      const allUsers = this.db.prepare('SELECT id FROM users').all();
      allUsers.forEach(user => {
        const userNotificationId = `notif${Date.now()}_${user.id}`;
        this.db.prepare(`
          INSERT INTO notifications (id, userId, title, message, type, read, createdAt, metadata)
          VALUES (?, ?, ?, ?, ?, false, ?, ?)
        `).run(userNotificationId, user.id, title, message, type, createdAt, JSON.stringify(metadata));
      });

      console.log(`📬 Notification created for all ${allUsers.length} users: ${title}`);
      return notificationId;
    } catch (error) {
      console.error('❌ Failed to create notification:', error);
      throw error;
    }
  }

  // Notification triggers for different system events
  onUserCreated(newUser, createdBy) {
    this.createNotification(
      'New User Created',
      `${newUser.name} has been added to the system as a ${newUser.role}.`,
      'success',
      null,
      'admin',
      { userId: newUser.id, userEmail: newUser.email, createdBy }
    );
  }

  onBillCreated(bill, customer, createdBy) {
    // Notify customer
    this.createNotification(
      'New Bill Generated',
      `Your water bill for ${new Date(bill.periodStart).toLocaleDateString()} - ${new Date(bill.periodEnd).toLocaleDateString()} is now available. Amount: KES ${bill.amount}`,
      'info',
      customer.id,
      null,
      { billId: bill.id, amount: bill.amount, periodStart: bill.periodStart, periodEnd: bill.periodEnd }
    );

    // Notify admin/manager
    this.createNotification(
      'Bill Generated',
      `New bill generated for ${customer.name}. Amount: KES ${bill.amount}`,
      'info',
      null,
      'admin',
      { billId: bill.id, customerId: customer.id, customerName: customer.name, amount: bill.amount, createdBy }
    );
  }

  onPaymentCreated(payment, customer, bill) {
    // Notify customer
    this.createNotification(
      'Payment Received',
      `Your payment of KES ${payment.amount} via ${payment.method.toUpperCase()} has been processed. Reference: ${payment.reference}`,
      'success',
      customer.id,
      null,
      { paymentId: payment.id, amount: payment.amount, method: payment.method, reference: payment.reference, billId: bill.id }
    );

    // Notify admin/manager
    this.createNotification(
      'Payment Processed',
      `${customer.name} made a payment of KES ${payment.amount} via ${payment.method.toUpperCase()}`,
      'success',
      null,
      'admin',
      { paymentId: payment.id, customerId: customer.id, customerName: customer.name, amount: payment.amount, method: payment.method, reference: payment.reference }
    );
  }

  onUserLogin(user) {
    // Welcome notification for new login
    this.createNotification(
      'Welcome Back!',
      `You have successfully logged into AquaFlow at ${new Date().toLocaleTimeString()}`,
      'info',
      user.id,
      null,
      { loginTime: new Date().toISOString() }
    );

    // First time login notification
    const existingNotifications = this.db.prepare('SELECT COUNT(*) as count FROM notifications WHERE userId = ?').get(user.id);
    if (existingNotifications.count === 1) {
      setTimeout(() => {
        this.createNotification(
          'Welcome to AquaFlow!',
          `Your account was created on ${new Date(user.createdAt).toLocaleDateString()}. You are now an active user in the water management system.`,
          'success',
          user.id,
          null,
          { isFirstLogin: true, accountCreated: user.createdAt }
        );
      }, 2000); // Delay to show after welcome message
    }
  }

  onMeterCreated(meter, customer, createdBy) {
    // Notify customer
    this.createNotification(
      'Meter Installed',
      `A new water meter (${meter.serialNumber}) has been installed at your property.`,
      'info',
      customer.id,
      null,
      { meterId: meter.id, serialNumber: meter.serialNumber, location: meter.location }
    );

    // Notify admin/manager
    this.createNotification(
      'Meter Installation',
      `New meter installed for ${customer.name}. Meter: ${meter.serialNumber}`,
      'info',
      null,
      'admin',
      { meterId: meter.id, customerId: customer.id, customerName: customer.name, serialNumber: meter.serialNumber, createdBy }
    );
  }

  onUsageRecorded(usage, customer) {
    this.createNotification(
      'Usage Recorded',
      `Your water usage for ${new Date(usage.date).toLocaleDateString()} has been recorded: ${usage.volume}L`,
      'info',
      customer.id,
      null,
      { usageId: usage.id, volume: usage.volume, date: usage.date }
    );
  }

  onAlertCreated(alert, customer, createdBy) {
    // Notify customer
    this.createNotification(
      'System Alert',
      `${alert.type.charAt(0).toUpperCase() + alert.type.slice(1)} alert: ${alert.message}`,
      'warning',
      customer.id,
      null,
      { alertId: alert.id, type: alert.type, message: alert.message }
    );

    // Notify admin/manager
    this.createNotification(
      'Alert Triggered',
      `Alert triggered for ${customer.name}: ${alert.type} - ${alert.message}`,
      'warning',
      null,
      'admin',
      { alertId: alert.id, customerId: customer.id, customerName: customer.name, type: alert.type, message: alert.message, createdBy }
    );
  }

  onSystemMaintenance(message, scheduledBy) {
    this.createNotification(
      'Scheduled Maintenance',
      `System maintenance scheduled: ${message}`,
      'warning',
      null,
      'admin',
      { maintenance: true, scheduledBy, message }
    );

    this.createNotification(
      'System Maintenance',
      `AquaFlow system will undergo maintenance: ${message}`,
      'warning',
      null,
      'customer',
      { maintenance: true, message }
    );
  }

  onBillOverdue(bill, customer) {
    this.createNotification(
      'Bill Overdue',
      `Your water bill of KES ${bill.amount} is overdue. Please make payment to avoid service interruption.`,
      'error',
      customer.id,
      null,
      { billId: bill.id, amount: bill.amount, dueDate: bill.periodEnd, overdue: true }
    );
  }

  onLowWaterLevel(customer, level, meterId) {
    this.createNotification(
      'Low Water Level',
      `Your water tank level is low (${level}%). Please consider refilling soon.`,
      'warning',
      customer.id,
      null,
      { level, meterId, type: 'low_water' }
    );
  }
}

module.exports = new NotificationService();
