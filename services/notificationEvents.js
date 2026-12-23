// services/notificationEvents.js
const { notifyUser } = require('../controllers/notificationController');

/* ═══════════════════════════════════════════════════════════════
   Helpers
   ═══════════════════════════════════════════════════════════════ */
const _fmt = (n) => {
  const num = parseFloat(String(n ?? '0'));
  return isNaN(num)
    ? '0'
    : num.toLocaleString('en-US', { maximumFractionDigits: 2 });
};

/** Emoji per order/delivery status */
const _emojiForStatus = (s) => {
  switch (String(s || '').toLowerCase()) {
    case 'pending':     return '⏳';
    case 'processing':  return '👨‍🍳';
    case 'ready':       return '✅';
    case 'in_transit':  return '🚚';
    case 'delivered':   return '🎉';
    case 'cancelled':   return '❌';
    default:            return '📦';
  }
};

/** Friendly status title */
const _statusTitle = (status, orderId) => {
  switch (String(status || '').toLowerCase()) {
    case 'pending':     return `📦 Your order #${orderId} is in!`;
    case 'processing':  return `👨‍🍳 Order #${orderId} is being prepared`;
    case 'ready':       return `✅ Order #${orderId} is READY!`;
    case 'in_transit':  return `🚚 Order #${orderId} is on the move`;
    case 'delivered':   return `🎉 Delivered — enjoy your order #${orderId}!`;
    case 'cancelled':   return `❌ Order #${orderId} was cancelled`;
    default:            return `📦 Order #${orderId} update`;
  }
};

/** Friendly status body — celebratory, informative, actionable */
const _statusBody = (status, order) => {
  const emoji = _emojiForStatus(status);
  const amount = `${_fmt(order?.final_amount ?? order?.total_amount ?? 0)} RWF`;

  switch (String(status || '').toLowerCase()) {
    case 'pending':
      return `${emoji} We've received your order #${order.id} (${amount}). The trader will review and confirm it shortly — we'll keep you posted at every step. Thank you for trusting Umucuruzi!`;

    case 'processing':
      return `${emoji} Good news! Your order #${order.id} is being prepared with care right now. We'll let you know the moment it's ready — keep an eye out. Thank you for shopping with us!`;

    case 'ready':
      return `${emoji} Your order #${order.id} is READY! ${amount} is all it takes to pick it up. We've prepared everything fresh for you — come grab it whenever you're ready. Thanks for your patience!`;

    case 'in_transit':
      return `${emoji} Your order #${order.id} is on the move! Our delivery agent is bringing it straight to you — expect it any moment. Sit back and relax, we've got this.`;

    case 'delivered':
      return `${emoji} Delivered! Your order #${order.id} (${amount}) is at your doorstep. Thank you for shopping with Umucuruzi — we hope you love it. If you're happy, please rate the trader — it means the world to them.`;

    case 'cancelled':
      return `${emoji} Your order #${order.id} has been cancelled. No worries — no charge has been made. If you have any questions, just reach out to the trader. We hope to serve you again soon.`;

    default:
      return `${emoji} Your order #${order.id} is now ${String(status || '').replace(/_/g, ' ')}. Thank you for choosing Umucuruzi!`;
  }
};

/** Delivery status title */
const _deliveryTitle = (status, orderId) => {
  switch (String(status || '').toLowerCase()) {
    case 'pending':     return `📦 Delivery for order #${orderId} is being assigned`;
    case 'accepted':    return `✅ Agent accepted delivery — order #${orderId}`;
    case 'picked_up':   return `📦 Package picked up — order #${orderId}`;
    case 'in_transit':  return `🚚 On the way — order #${orderId}`;
    case 'delivered':   return `🎉 Delivered — order #${orderId}`;
    default:            return `📦 Delivery update — order #${orderId}`;
  }
};

/** Delivery status body */
const _deliveryBody = (status, order, agentName = null) => {
  const who = agentName ? `Agent ${agentName}` : 'Your delivery agent';
  switch (String(status || '').toLowerCase()) {
    case 'pending':
      return `We're assigning a delivery agent for your order #${order.id}. You'll be notified the moment it's picked up.`;
    case 'accepted':
      return `${who} has accepted your delivery for order #${order.id}. They'll be on their way soon — keep your phone nearby!`;
    case 'picked_up':
      return `Your package for order #${order.id} has been picked up. Next stop: you!`;
    case 'in_transit':
      return `${who} is on the way with your order #${order.id}. Expect the delivery very soon — sit back and relax.`;
    case 'delivered':
      return `Delivered! Your order #${order.id} is at your doorstep. Thank you for shopping with Umucuruzi — we hope to see you again soon.`;
    default:
      return `Delivery update for order #${order.id}: ${String(status || '').replace(/_/g, ' ')}`;
  }
};

/* ═══════════════════════════════════════════════════════════════
   New order message (for the trader) — celebratory + item list
   ═══════════════════════════════════════════════════════════════ */
function buildOrderMessage(customerName, items, promoCode, discountRwf) {
  const list = Array.isArray(items) ? items : [];
  const itemCount = list.reduce((s, i) => s + (Number(i.quantity) || 0), 0);

  const lines = [
    `🎉 You have a new order from ${customerName}!`,
  ];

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

  lines.push('Tap to view and confirm the order.');

  return lines.join('\n');
}

/* ═══════════════════════════════════════════════════════════════
   EVENTS
   ═══════════════════════════════════════════════════════════════ */
const events = {
  /* ── New order placed (notifies the trader) ── */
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

    const amount = `${_fmt(order.final_amount ?? order.total_amount ?? 0)} RWF`;

    return notifyUser(order.trader_id, {
      title: `🛒 New order #${order.id} from ${customerName}`,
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
          amount_label: amount,
        },
        cta_label: 'View order',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Order status changed (notifies the customer) ── */
  async orderStatusChanged(order, newStatus) {
    const title = _statusTitle(newStatus, order.id);
    const message = _statusBody(newStatus, order);

    return notifyUser(order.customer_id, {
      title,
      message,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'order',
        related_id: order.id,
        orderId: order.id,
        status: newStatus,
        url: `/order/${order.id}`,
        order: {
          id: order.id,
          total_amount: order.total_amount,
          final_amount: order.final_amount,
          order_status: newStatus,
        },
        cta_label: 'View order',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Order confirmed by customer (notifies the trader) ── */
  async orderConfirmed(order, traderId) {
    const amount = `${_fmt(order.final_amount ?? order.total_amount ?? 0)} RWF`;

    return notifyUser(traderId, {
      title: `🎉 Order #${order.id} confirmed by customer!`,
      message: `Great news! The customer has confirmed receipt of order #${order.id} (${amount}). Payment should now be settled. Thank you for selling with Umucuruzi — we hope to bring you many more happy customers!`,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'order',
        related_id: order.id,
        orderId: order.id,
        url: `/order/${order.id}`,
        order: {
          id: order.id,
          final_amount: order.final_amount,
        },
        cta_label: 'View order',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Delivery assigned to an agent (notifies the agent) ── */
  async deliveryAssigned(order, agentId) {
    const amount = `${_fmt(order.final_amount ?? order.total_amount ?? 0)} RWF`;

    return notifyUser(agentId, {
      title: `🚚 New delivery for you — order #${order.id}`,
      message: `You've been assigned to deliver order #${order.id} (${amount}). Please accept the delivery and head to the pickup point. The customer is expecting you — thank you for delivering with Umucuruzi!`,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'delivery',
        related_id: order.id,
        orderId: order.id,
        url: `/order/${order.id}`,
        order: { id: order.id, final_amount: order.final_amount },
        cta_label: 'View delivery',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Delivery accepted by agent (notifies the customer) ── */
  async deliveryAccepted(order, agentName) {
    return notifyUser(order.customer_id, {
      title: `✅ Agent accepted your delivery — order #${order.id}`,
      message: `Good news! Agent ${agentName} has accepted the delivery of your order #${order.id}. They'll be picking up your package soon — keep your phone handy so you don't miss them.`,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'delivery',
        related_id: order.id,
        orderId: order.id,
        url: `/order/${order.id}`,
        agent_name: agentName,
      },
    });
  },

  /* ── Delivery status changed (notifies the customer) ── */
  async deliveryStatusChanged(order, status, agentName = null) {
    const title = _deliveryTitle(status, order.id);
    const message = _deliveryBody(status, order, agentName);

    return notifyUser(order.customer_id, {
      title,
      message,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'delivery',
        related_id: order.id,
        orderId: order.id,
        status,
        url: `/order/${order.id}`,
        agent_name: agentName,
        order: { id: order.id, final_amount: order.final_amount },
        cta_label: 'Track delivery',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Loyalty points earned ── */
  async loyaltyPointsEarned(customerId, orderId, points) {
    return notifyUser(customerId, {
      title: `🎉 You earned ${points} loyalty points!`,
      message: `You've earned ${points} loyalty points from order #${orderId} — bring them back next time for even better deals and exclusive rewards. Thank you for choosing Umucuruzi!`,
      related_type: 'loyalty',
      related_id: orderId,
      data: {
        type: 'general',
        related_id: orderId,
        orderId,
        points,
        url: '/(tabs)/loyalty',
      },
    });
  },

  /* ── Promo code issued to a customer ── */
  async promoCodeIssued(
    customerId,
    traderId,
    traderName,
    promoCode,
    discountPercent,
    validUntil,
  ) {
    return notifyUser(customerId, {
      title: `🎉 A gift from ${traderName} — ${discountPercent}% off!`,
      message: `${traderName} sent you a special promo code: ${promoCode}. Enjoy ${discountPercent}% off your next order — valid until ${validUntil}. Tap to browse the shop and use it before it's gone!`,
      related_type: 'trader',
      related_id: traderId,
      data: {
        type: 'promo',
        promoCode,
        traderId,
        discount_percent: discountPercent,
        valid_until: validUntil,
        url: `/trader/${traderId}`,
        cta_label: 'Shop now',
        cta_url: `/trader/${traderId}`,
      },
    });
  },

  /* ── Referral reward ── */
  async referralRewardEarned(userId, points) {
    return notifyUser(userId, {
      title: `🎉 Referral reward — ${points} points added!`,
      message: `Awesome! You earned ${points} loyalty points because someone you referred completed their first order. Thank you for helping Umucuruzi grow — you're a star!`,
      related_type: 'referral',
      data: {
        type: 'general',
        points,
        url: '/(tabs)/loyalty',
      },
    });
  },

  /* ── Welcome bonus ── */
  async welcomeBonusApplied(userId) {
    return notifyUser(userId, {
      title: `🎁 Welcome to Umucuruzi — bonus applied!`,
      message: `Your first order is complete — we've applied your welcome bonus to your account. Thank you for joining Umucuruzi! We're delighted to have you — enjoy shopping with us!`,
      related_type: 'welcome',
      data: {
        type: 'general',
        url: '/(tabs)/home',
      },
    });
  },
};

module.exports = events;
