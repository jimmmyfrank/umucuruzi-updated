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

/** Pull shop name from an order — falls back gracefully */
const _shopNameFromOrder = (order) => {
  return (
    order?.trader?.TraderProfile?.shop_name ||
    order?.trader?.full_name ||
    order?.shop_name ||
    'the shop'
  );
};

/** Compact "Shop · Items" label so the customer recognises the order
    without needing to remember the order id */
const _orderLabel = (order) => {
  const shop = _shopNameFromOrder(order);
  const items = order?.items || order?.order_items || [];

  if (Array.isArray(items) && items.length > 0) {
    const names = items
      .map((i) => i?.Product?.name || i?.name || i?.product?.name)
      .filter(Boolean);
    if (names.length === 1) return `${shop} · ${names[0]}`;
    if (names.length > 1) return `${shop} · ${names[0]} +${names.length - 1} more`;
  }

  return shop;
};

/** Short, readable status body — one line or two */
const _shortStatusBody = (status, order) => {
  const emoji = _emojiForStatus(status);
  const label = _orderLabel(order);

  switch (String(status || '').toLowerCase()) {
    case 'pending':
      return `${emoji} We got your order from ${label}. The shop will confirm it shortly.`;

    case 'processing':
      return `${emoji} ${label} is being prepared right now — we'll let you know when it's ready.`;

    case 'ready':
      return `${emoji} ${label} is ready! Come pick it up whenever you're ready.`;

    case 'in_transit':
      return `${emoji} ${label} is on the way — expect it any moment.`;

    case 'delivered':
      return `${emoji} ${label} has been delivered. Thank you for shopping with Umucuruzi!`;

    case 'cancelled':
      return `${emoji} ${label} was cancelled. No charge was made — we hope to serve you soon.`;

    default:
      return `${emoji} ${label} — order #${order.id} is now ${String(status || '').replace(/_/g, ' ')}.`;
  }
};

/** Short status title — includes the shop name */
const _statusTitle = (status, order) => {
  const shop = _shopNameFromOrder(order);

  switch (String(status || '').toLowerCase()) {
    case 'pending':     return `📦 Order received — ${shop}`;
    case 'processing':  return `👨‍🍳 Being prepared — ${shop}`;
    case 'ready':       return `✅ Ready for pickup — ${shop}`;
    case 'in_transit':  return `🚚 On the way — ${shop}`;
    case 'delivered':   return `🎉 Delivered — ${shop}`;
    case 'cancelled':   return `❌ Cancelled — ${shop}`;
    default:            return `📦 Order update — ${shop}`;
  }
};

/** Delivery status title — includes the shop name */
const _deliveryTitle = (status, order) => {
  const shop = _shopNameFromOrder(order);
  switch (String(status || '').toLowerCase()) {
    case 'pending':     return `📦 Assigning agent — ${shop}`;
    case 'accepted':    return `✅ Agent accepted — ${shop}`;
    case 'picked_up':   return `📦 Picked up — ${shop}`;
    case 'in_transit':  return `🚚 On the way — ${shop}`;
    case 'delivered':   return `🎉 Delivered — ${shop}`;
    default:            return `📦 Delivery update — ${shop}`;
  }
};

/** Short delivery body — includes shop + product */
const _deliveryBody = (status, order, agentName = null) => {
  const label = _orderLabel(order);
  const who = agentName ? `Agent ${agentName}` : 'Your agent';

  switch (String(status || '').toLowerCase()) {
    case 'pending':
      return `📦 We're assigning a delivery agent for ${label}.`;
    case 'accepted':
      return `✅ ${who} accepted the delivery for ${label}.`;
    case 'picked_up':
      return `📦 ${label} has been picked up — next stop: you.`;
    case 'in_transit':
      return `🚚 ${who} is on the way with ${label}.`;
    case 'delivered':
      return `🎉 ${label} delivered. Thank you for shopping with Umucuruzi!`;
    default:
      return `📦 ${label} — delivery status: ${String(status || '').replace(/_/g, ' ')}`;
  }
};

/* ═══════════════════════════════════════════════════════════════
   New order message (for the trader)
   ═══════════════════════════════════════════════════════════════ */
function buildOrderMessage(customerName, items, promoCode, discountRwf) {
  const list = Array.isArray(items) ? items : [];
  const itemCount = list.reduce((s, i) => s + (Number(i.quantity) || 0), 0);

  const lines = [`🎉 New order from ${customerName}!`];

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

  lines.push('Tap to view and confirm.');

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
        },
        cta_label: 'View order',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Order status changed (notifies the customer) ── */
  async orderStatusChanged(order, newStatus) {
    return notifyUser(order.customer_id, {
      title: _statusTitle(newStatus, order),
      message: _shortStatusBody(newStatus, order),
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'order',
        related_id: order.id,
        orderId: order.id,
        status: newStatus,
        url: `/order/${order.id}`,
        shop_name: _shopNameFromOrder(order),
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
      title: `🎉 Order #${order.id} confirmed!`,
      message: `The customer confirmed receipt — ${amount}. Thank you for selling with Umucuruzi!`,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'order',
        related_id: order.id,
        orderId: order.id,
        url: `/order/${order.id}`,
        order: { id: order.id, final_amount: order.final_amount },
        cta_label: 'View order',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Delivery assigned (notifies the agent) ── */
  async deliveryAssigned(order, agentId) {
    const amount = `${_fmt(order.final_amount ?? order.total_amount ?? 0)} RWF`;
    return notifyUser(agentId, {
      title: `🚚 New delivery — order #${order.id}`,
      message: `You've been assigned to deliver order #${order.id} (${amount}). Tap to accept.`,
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

  /* ── Delivery accepted (notifies the customer) ── */
  async deliveryAccepted(order, agentName) {
    const label = _orderLabel(order);
    return notifyUser(order.customer_id, {
      title: `✅ Agent accepted — ${_shopNameFromOrder(order)}`,
      message: `Agent ${agentName} accepted the delivery for ${label}. They'll be on their way soon.`,
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'delivery',
        related_id: order.id,
        orderId: order.id,
        url: `/order/${order.id}`,
        agent_name: agentName,
        shop_name: _shopNameFromOrder(order),
      },
    });
  },

  /* ── Delivery status changed (notifies the customer) ── */
  async deliveryStatusChanged(order, status, agentName = null) {
    return notifyUser(order.customer_id, {
      title: _deliveryTitle(status, order),
      message: _deliveryBody(status, order, agentName),
      related_type: 'order',
      related_id: order.id,
      data: {
        type: 'delivery',
        related_id: order.id,
        orderId: order.id,
        status,
        url: `/order/${order.id}`,
        agent_name: agentName,
        shop_name: _shopNameFromOrder(order),
        order: { id: order.id, final_amount: order.final_amount },
        cta_label: 'Track delivery',
        cta_url: `/order/${order.id}`,
      },
    });
  },

  /* ── Loyalty points ── */
  async loyaltyPointsEarned(customerId, orderId, points, shopName = null) {
    const from = shopName ? ` from ${shopName}` : '';
    return notifyUser(customerId, {
      title: `🎉 You earned ${points} loyalty points!`,
      message: `You earned ${points} points${from} — use them next time for even better deals. Thanks for choosing Umucuruzi!`,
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

  /* ── Promo code issued ── */
  async promoCodeIssued(
    customerId,
    traderId,
    traderName,
    promoCode,
    discountPercent,
    validUntil,
  ) {
    return notifyUser(customerId, {
      title: `🎉 ${discountPercent}% off — ${traderName}`,
      message: `${traderName} sent you a promo code: ${promoCode}. Enjoy ${discountPercent}% off — valid until ${validUntil}. Tap to shop now.`,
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
      title: `🎉 Referral reward — ${points} points!`,
      message: `You earned ${points} loyalty points because someone you referred completed their first order. Thank you!`,
      related_type: 'referral',
      data: { type: 'general', points, url: '/(tabs)/loyalty' },
    });
  },

  /* ── Welcome bonus ── */
  async welcomeBonusApplied(userId) {
    return notifyUser(userId, {
      title: `🎁 Welcome to Umucuruzi!`,
      message: `Your first order is complete — your welcome bonus has been applied. Thanks for joining us!`,
      related_type: 'welcome',
      data: { type: 'general', url: '/(tabs)/home' },
    });
  },
};

module.exports = events;
