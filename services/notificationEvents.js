// services/notificationEvents.js
const { notifyUser } = require('../controllers/notificationController');

/* ═══════════════════════════════════════════════════════════════
   Helper — build the new-order message with items + quantities
   ═══════════════════════════════════════════════════════════════ */
const _fmt = (n) => {
  const num = parseFloat(String(n ?? '0'));
  return isNaN(num)
    ? '0'
    : num.toLocaleString('en-US', { maximumFractionDigits: 2 });
};

function buildOrderMessage(customerName, items, promoCode, discountRwf) {
  const list = Array.isArray(items) ? items : [];
  const itemCount = list.reduce((s, i) => s + (Number(i.quantity) || 0), 0);

  const lines = [`You have a new order from ${customerName}`];

  if (list.length > 0) {
    lines.push(`${itemCount} ${itemCount === 1 ? 'item' : 'items'}:`);
    for (const it of list) {
      const qty = Number(it.quantity) || 0;
      const sub = Number(it.subtotal) || 0;
      lines.push(`• ${it.name} × ${qty} — ${_fmt(sub)} RWF`);
    }
  }

  if (promoCode) {
    lines.push(
      `Promo ${promoCode}${
        discountRwf != null ? ` (-${_fmt(discountRwf)} RWF)` : ''
      }`,
    );
  }

  return lines.join('\n');
}

const events = {
  /* ═════════════════════════════════════════════════════════════
     orderPlaced — extended with items + itemCount
     ═════════════════════════════════════════════════════════════ */
  async orderPlaced(
    order,
    customerName,
    promoCode = null,
    discountRwf = null,
    items = [],
    itemCount = 0,
  ) {
    const message = buildOrderMessage(
      customerName,
      items,
      promoCode,
      discountRwf,
    );

    const normalizedItems = (Array.isArray(items) ? items : []).map((i) => ({
      product_id: i.product_id,
      name: i.name,
      quantity: Number(i.quantity) || 0,
      unit_price: Number(i.unit_price) || 0,
      subtotal: Number(i.subtotal) || 0,
      image: i.image || null,
    }));

    const totalQty =
      itemCount ||
      normalizedItems.reduce((s, i) => s + (Number(i.quantity) || 0), 0);

    return notifyUser(order.trader_id, {
      title: `🛒 New Order #${order.id}`,
      message,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'order',
        related_id: order.id,
        orderId: order.id,
        url: `/order/${order.id}`,
        promo_code: promoCode,
        discount_amount: discountRwf,
        item_count: totalQty,
        items: normalizedItems,
        order: {
          id: order.id,
          total_amount: order.total_amount,
          final_amount: order.final_amount,
          delivery_type: order.delivery_type,
          customer_name: customerName,
        },
      },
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
    validUntil,
  ) {
    return notifyUser(customerId, {
      title: `🎉 Special promo from ${traderName}`,
      message: `You have a promo code from ${traderName}: ${promoCode}. ${discountPercent}% off on your next order. Valid until ${validUntil}. Tap to browse the shop and use it.`,
      related_type: 'trader',
      related_id: traderId,
      data: { type: 'promo', promoCode, traderId },
    });
  },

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
