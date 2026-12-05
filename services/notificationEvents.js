// services/notificationEvents.js
const { notifyUser } = require('../controllers/notificationController');

const events = {
  async orderPlaced(order, customerName, promoCode = null, discountRwf = null) {
    let message = `You have a new order from ${customerName}`;
    if (promoCode) message += ` — promo ${promoCode} (-${discountRwf} RWF)`;

    return notifyUser(order.trader_id, {
      title: 'New Order',
      message,
      related_type: 'order',
      related_id: order.id,
      data: { type: 'order', related_id: order.id, orderId: order.id },
    });
  },

  async orderStatusChanged(order, newStatus) {
    return notifyUser(order.customer_id, {
      title: `Order #${order.id} updated`,
      message: `Your order status is now: ${newStatus}`,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'order',
        related_id: order.id,
        orderId: order.id,
        status: newStatus,
      },
    });
  },

  async orderConfirmed(order, traderId) {
    return notifyUser(traderId, {
      title: 'Order Confirmed',
      message: `Order #${order.id} has been confirmed as received by the customer.`,
      related_type: 'order',
      related_id: order.id,
      data: { type: 'order', related_id: order.id, orderId: order.id },
    });
  },

  async deliveryAssigned(order, agentId) {
    return notifyUser(agentId, {
      title: 'New delivery assigned',
      message: `You have been assigned to deliver order #${order.id}.`,
      related_type: 'order',
      related_id: order.id,
      data: { type: 'delivery', related_id: order.id, orderId: order.id },
    });
  },

  async deliveryAccepted(order, agentName) {
    return notifyUser(order.customer_id, {
      title: 'Delivery Accepted',
      message: `Your order ${order.id} has been accepted by agent ${agentName}`,
      related_type: 'order',
      related_id: order.id,
      data: { type: 'delivery', related_id: order.id, orderId: order.id },
    });
  },

  async deliveryStatusChanged(order, status) {
    return notifyUser(order.customer_id, {
      title: `Delivery ${status}`,
      message: `Your order ${order.id} is now ${status}`,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'delivery',
        related_id: order.id,
        orderId: order.id,
        status,
      },
    });
  },

  async loyaltyPointsEarned(customerId, orderId, points) {
    return notifyUser(customerId, {
      title: 'Loyalty Points Earned! 🎉',
      message: `You earned ${points} loyalty points from order #${orderId}`,
      related_type: 'loyalty',
      related_id: orderId,
      data: { type: 'general', related_id: orderId, orderId, points },
    });
  },

  async promoCodeIssued(
    customerId,
    traderId,
    traderName,
    promoCode,
    discountPercent,
    validUntil
  ) {
    return notifyUser(customerId, {
      title: `🎉 Special promo from ${traderName}`,
      message: `You have a promo code from ${traderName}: ${promoCode}. ${discountPercent}% off on your next order. Valid until ${validUntil}. Tap to browse the shop and use it.`,
      related_type: 'trader',
      related_id: traderId,
      data: { type: 'promo', promoCode, traderId },
    });
  },

  // ⬇️ NEW — referral + welcome (found in your orderController.js)
  async referralRewardEarned(userId, points) {
    return notifyUser(userId, {
      title: '🎉 Referral reward earned!',
      message: `You earned ${points} loyalty points because someone you referred completed their first order.`,
      related_type: 'referral',
      data: { type: 'general', points },
    });
  },

  async welcomeBonusApplied(userId) {
    return notifyUser(userId, {
      title: 'Welcome bonus applied 🎁',
      message: 'Your first order is complete. Thanks for joining Umucuruzi!',
      related_type: 'welcome',
      data: { type: 'general' },
    });
  },
};

module.exports = events;
