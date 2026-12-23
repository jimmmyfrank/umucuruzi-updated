// controllers/orderController.js
const {
  Order, OrderItem, Product, User, TraderProfile, DeliveryAssignment,
  Loyalty, CartItem, PromoCode, PromoCodeUsage,
  ReferralReward, sequelize
} = require('../models');
const { Op } = require('sequelize');
const events = require('../services/notificationEvents');

const MIN_LOYALTY_POINTS_FOR_PROMO = 1;
const LOYALTY_POINTS_PER_ORDER =
  parseInt(process.env.LOYALTY_POINTS_PER_ORDER, 10) || 5;

/* ─────────────────────────────────────────────────────────────────────
   Promo helpers
   ───────────────────────────────────────────────────────────────────── */
const PROMO_INCLUDE = {
  model: PromoCode,
  as: 'PromoCode',
  attributes: [
    'id', 'code', 'discount_type', 'discount_value',
    'description', 'audience'
  ]
};

const validatePromoForTrader = async (rawCode, traderId, userId, transaction) => {
  if (!rawCode || !String(rawCode).trim()) {
    return { valid: false, reason: null, scope: null, promo: null };
  }
  const code = String(rawCode).trim().toUpperCase();

  const promo = await PromoCode.findOne({
    where: { code, trader_id: traderId },
    transaction
  });

  if (!promo) {
    return {
      valid: false,
      reason: 'Promo code is not valid for this order',
      scope: null,
      promo: null
    };
  }
  if (!promo.is_active) {
    return {
      valid: false,
      reason: 'This promo code is no longer active',
      scope: promo.audience || 'loyal',
      promo: null
    };
  }

  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (promo.start_date) {
    const s = new Date(promo.start_date); s.setHours(0, 0, 0, 0);
    if (s > today) {
      return {
        valid: false,
        reason: 'This promo code is not yet active',
        scope: promo.audience || 'loyal',
        promo: null
      };
    }
  }
  if (promo.end_date) {
    const e = new Date(promo.end_date); e.setHours(23, 59, 59, 999);
    if (e < today) {
      return {
        valid: false,
        reason: 'This promo code has expired',
        scope: promo.audience || 'loyal',
        promo: null
      };
    }
  }
  if (promo.usage_limit != null && promo.used_count >= promo.usage_limit) {
    return {
      valid: false,
      reason: 'This promo code has reached its usage limit',
      scope: promo.audience || 'loyal',
      promo: null
    };
  }

  const audience = promo.audience || 'loyal';
  if (MIN_LOYALTY_POINTS_FOR_PROMO > 0 && audience === 'loyal') {
    const orderCount = await Order.count({
      where: { customer_id: userId, trader_id: traderId },
      transaction
    });
    if (orderCount < 1) {
      return {
        valid: false,
        reason:
          'This promo code is exclusive to loyal customers of this shop. Place your first order to unlock it.',
        scope: 'loyal',
        promo: null
      };
    }
  }

  return { valid: true, reason: null, scope: audience, promo };
};

const computeDiscount = (promo, amount) => {
  if (!promo) return 0;
  const value = parseFloat(promo.discount_value) || 0;
  const raw = promo.discount_type === 'percentage'
    ? (amount * value) / 100
    : value;
  const capped = Math.min(raw, amount);
  return Math.round(capped * 100) / 100;
};

/* ─────────────────────────────────────────────────────────────────────
   Celebration helpers — for gorgeous, joy-inducing notifications
   ───────────────────────────────────────────────────────────────────── */

/** Format money with thousands separators + " RWF" */
const fmtRwf = (n) => {
  const num = parseFloat(String(n ?? 0));
  return `${(isNaN(num) ? 0 : num).toLocaleString('en-US', {
    maximumFractionDigits: 2,
  })} RWF`;
};

/** Friendly status label (e.g. "ready" → "Ready for pickup") */
const friendlyStatusLabel = (status) => {
  switch (String(status || '').toLowerCase()) {
    case 'pending':     return 'Pending';
    case 'processing':  return 'Being prepared';
    case 'ready':       return 'Ready';
    case 'in_transit':  return 'On the way';
    case 'delivered':   return 'Delivered';
    case 'cancelled':   return 'Cancelled';
    default:            return String(status || '').replace(/_/g, ' ');
  }
};

/** Emoji for status */
const statusEmoji = (status) => {
  switch (String(status || '').toLowerCase()) {
    case 'pending':     return '⏳';
    case 'processing':  return '👨‍🍳';
    case 'ready':       return '✅';
    case 'in_transit':  return '🚚';
    case 'delivered':   return '🎉';
    case 'cancelled':   return '❌';
    default:            return '📦';
  }
};

/** Short friendly status message — celebratory, informative */
const buildStatusBody = (status, order, extra = {}) => {
  const label = friendlyStatusLabel(status);
  const emoji = statusEmoji(status);
  const amount = fmtRwf(order.final_amount ?? order.total_amount ?? 0);

  switch (String(status || '').toLowerCase()) {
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

    case 'pending':
    default:
      return `${emoji} We've received your order #${order.id} (${amount}). The trader will review and confirm it shortly — we'll keep you posted at every step. Thank you for trusting Umucuruzi!`;
  }
};

/* ─────────────────────────────────────────────────────────────────────
   POST /orders/validate-promo
   ───────────────────────────────────────────────────────────────────── */
exports.validatePromoCode = async (req, res) => {
  try {
    const { code } = req.body;
    if (!code || !String(code).trim()) {
      return res.status(400).json({ error: 'Promo code is required' });
    }

    const cartItems = await CartItem.findAll({
      where: { user_id: req.user.id },
      include: [{ model: Product }]
    });
    if (cartItems.length === 0) {
      return res.status(400).json({ error: 'Your cart is empty' });
    }

    const perTraderSubtotal = {};
    cartItems.forEach((item) => {
      const tid = item.Product.trader_id;
      perTraderSubtotal[tid] =
        (perTraderSubtotal[tid] || 0) + item.quantity * parseFloat(item.Product.price);
    });

    const per_trader = [];
    let total_discount = 0;
    let anyValid = false;

    for (const traderId of Object.keys(perTraderSubtotal)) {
      const subtotal = perTraderSubtotal[traderId];
      const r = await validatePromoForTrader(code, traderId, req.user.id, null);

      if (r.valid) {
        anyValid = true;
        const discount = computeDiscount(r.promo, subtotal);
        total_discount += discount;
        per_trader.push({
          trader_id: Number(traderId),
          valid: true,
          code: r.promo.code,
          discount_type: r.promo.discount_type,
          discount_value: parseFloat(r.promo.discount_value),
          subtotal,
          discount,
          final: Math.max(subtotal - discount, 0),
          scope: r.scope,
          scope_label:
            r.scope === 'loyal' ? 'Loyal customers only' : 'All customers'
        });
      } else {
        per_trader.push({
          trader_id: Number(traderId),
          valid: false,
          reason: r.reason,
          scope: r.scope,
          scope_label:
            r.scope === 'loyal' ? 'Loyal customers only'
            : r.scope === 'all' ? 'All customers'
            : null,
          subtotal
        });
      }
    }

    return res.json({
      valid: anyValid,
      code: String(code).trim().toUpperCase(),
      total_discount: Math.round(total_discount * 100) / 100,
      per_trader
    });
  } catch (err) {
    console.error('validatePromoCode error:', err);
    return res.status(500).json({ error: err.message });
  }
};

/* ─────────────────────────────────────────────────────────────────────
   POST /orders
   ───────────────────────────────────────────────────────────────────── */
exports.createOrder = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { delivery_type, delivery_address, payment_method, promo_code } = req.body;

    const cartItems = await CartItem.findAll({
      where: { user_id: req.user.id },
      include: [{ model: Product }],
      transaction
    });

    if (cartItems.length === 0) {
      await transaction.rollback();
      return res.status(400).json({ error: 'Your cart is empty' });
    }

    const grouped = cartItems.reduce((acc, item) => {
      const tid = item.Product.trader_id;
      if (!acc[tid]) acc[tid] = [];
      acc[tid].push(item);
      return acc;
    }, {});

    const orders = [];
    const promo_errors = [];
    const applied_promos = [];
    const pendingNotifs = [];

    for (const traderId of Object.keys(grouped)) {
      const items = grouped[traderId];

      let total = 0;
      const orderItemsData = items.map((cart) => {
        const subtotal = cart.quantity * parseFloat(cart.Product.price);
        total += subtotal;
        return {
          product_id: cart.Product.id,
          quantity: cart.quantity,
          price_at_time: cart.Product.price,
          subtotal
        };
      });

      /* ── Rich items list for notification ── */
      const itemsForNotif = items.map((cart) => ({
        product_id: cart.Product.id,
        name: cart.Product.name,
        quantity: cart.quantity,
        unit_price: parseFloat(cart.Product.price),
        subtotal:
          Math.round(cart.quantity * parseFloat(cart.Product.price) * 100) / 100,
        image:
          Array.isArray(cart.Product.images) && cart.Product.images.length
            ? cart.Product.images[0]
            : (typeof cart.Product.images === 'string'
                ? (() => { try { const a = JSON.parse(cart.Product.images); return a[0] || null; } catch { return cart.Product.images; } })()
                : null),
      }));

      let promo = null;
      let discountAmount = 0;

      if (promo_code) {
        const r = await validatePromoForTrader(promo_code, traderId, req.user.id, transaction);
        if (r.valid) {
          promo = r.promo;
          discountAmount = computeDiscount(promo, total);

          applied_promos.push({
            trader_id: Number(traderId),
            code: r.promo.code,
            discount_amount: discountAmount,
            scope: r.scope,
            scope_label:
              r.scope === 'loyal' ? 'Loyal customers only' : 'All customers'
          });
        } else if (r.reason) {
          promo_errors.push({
            trader_id: Number(traderId),
            reason: r.reason,
            scope: r.scope,
            scope_label:
              r.scope === 'loyal' ? 'Loyal customers only'
              : r.scope === 'all' ? 'All customers'
              : null
          });
        }
      }

      const finalAmount = Math.max(total - discountAmount, 0);

      const order = await Order.create({
        customer_id: req.user.id,
        trader_id: traderId,
        delivery_type,
        delivery_address: delivery_type === 'delivery' ? delivery_address : null,
        total_amount: total,
        promo_code_id: promo ? promo.id : null,
        discount_amount: discountAmount,
        final_amount: finalAmount,
        payment_method: payment_method || 'pay_on_delivery',
        order_status: 'pending',
        payment_status: 'pending'
      }, { transaction });

      for (const item of orderItemsData) {
        await OrderItem.create({ ...item, order_id: order.id }, { transaction });
      }

      if (promo) {
        await PromoCodeUsage.create({
          promo_code_id: promo.id,
          order_id: order.id,
          user_id: req.user.id,
          used_at: new Date()
        }, { transaction });

        await promo.update(
          { used_count: (promo.used_count || 0) + 1 },
          { transaction }
        );
      }

      pendingNotifs.push({
        order: order.toJSON(),
        customerName: req.user.full_name,
        promoCode: promo ? promo.code : null,
        discountAmount: promo ? discountAmount : null,
        items: itemsForNotif,
        itemCount: itemsForNotif.reduce((s, i) => s + i.quantity, 0),
      });

      orders.push(order);
    }

    await CartItem.destroy({ where: { user_id: req.user.id }, transaction });
    await transaction.commit();

    for (const p of pendingNotifs) {
      await events.orderPlaced(
        p.order,
        p.customerName,
        p.promoCode,
        p.discountAmount,
        p.items,
        p.itemCount
      );
    }

    return res.status(201).json({
      orders,
      promo_errors,
      applied_promos,
      is_loyal_customer: true,
      loyalty: {
        points_earned: 0,
        note: 'Points will be awarded when the order is delivered.',
      },
    });
  } catch (err) {
    await transaction.rollback();
    console.error('createOrder error:', err);
    return res.status(500).json({ error: err.message });
  }
};

/* ─────────────────────────────────────────────────────────────────────
   GETTERS
   ───────────────────────────────────────────────────────────────────── */
exports.getMyOrders = async (req, res) => {
  try {
    const whereClause = {};
    if (req.user.role === 'trader')        whereClause.trader_id   = req.user.id;
    else if (req.user.role === 'customer') whereClause.customer_id = req.user.id;
    else if (req.user.role !== 'admin')    return res.status(403).json({ error: 'Unauthorized role' });

    const orders = await Order.findAll({
      where: whereClause,
      include: [
        { model: User, as: 'customer', attributes: ['id', 'full_name', 'username', 'phone'] },
        { model: OrderItem, include: [{ model: Product }] },
        { model: DeliveryAssignment, include: [{ model: User, as: 'agent', attributes: ['id', 'full_name'] }] },
        PROMO_INCLUDE
      ],
      order: [['created_at', 'DESC']]
    });
    res.json(orders);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

exports.getCustomerOrders = async (req, res) => {
  try {
    const orders = await Order.findAll({
      where: { customer_id: req.user.id },
      include: [
        {
          model: User, as: 'trader',
          attributes: ['id', 'full_name', 'username', 'phone', 'email', 'profile_image'],
          include: [{ model: TraderProfile, attributes: ['shop_name', 'district', 'sector'] }]
        },
        { model: OrderItem, include: [{ model: Product }] },
        { model: DeliveryAssignment, include: [{ model: User, as: 'agent', attributes: ['id', 'full_name', 'username'] }] },
        PROMO_INCLUDE
      ],
      order: [['created_at', 'DESC']]
    });
    res.json(orders);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

exports.getOrderById = async (req, res) => {
  try {
    const { id } = req.params;
    const { id: userId, role } = req.user;

    const whereClause = { id };
    if (role === 'customer')      whereClause.customer_id       = userId;
    else if (role === 'trader')   whereClause.trader_id         = userId;
    else if (role === 'agent')    whereClause.delivery_agent_id = userId;
    else if (role !== 'admin')    return res.status(403).json({ error: 'Unauthorized role' });

    const order = await Order.findOne({
      where: whereClause,
      include: [
        { model: User, as: 'customer', attributes: ['id', 'full_name', 'username', 'phone', 'email', 'profile_image'] },
        {
          model: User, as: 'trader',
          attributes: ['id', 'full_name', 'username', 'phone', 'email', 'profile_image'],
          include: [{ model: TraderProfile, attributes: ['shop_name', 'district', 'sector', 'description', 'payment_code', 'payment_phone'] }]
        },
        { model: OrderItem, include: [{ model: Product }] },
        { model: DeliveryAssignment, include: [{ model: User, as: 'agent', attributes: ['id', 'full_name', 'username', 'phone'] }] },
        PROMO_INCLUDE
      ]
    });

    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (err) {
    console.error('Error fetching order:', err);
    res.status(500).json({ error: err.message });
  }
};

exports.trackOrder = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { id: req.params.id, customer_id: req.user.id },
      include: [DeliveryAssignment, PROMO_INCLUDE]
    });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

/* ─────────────────────────────────────────────────────────────────────
   PUT /orders/:id/confirm
   ───────────────────────────────────────────────────────────────────── */
exports.confirmDelivery = async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const { id: orderId } = req.params;
    const customerId = req.user.id;

    const order = await Order.findOne({
      where: {
        id: orderId,
        customer_id: customerId,
        order_status: { [Op.in]: ['pending', 'processing', 'ready', 'in_transit', 'delivered'] }
      },
      transaction
    });

    if (!order) {
      await transaction.rollback();
      return res.status(404).json({ error: 'Order not found, or not in a confirmable state' });
    }

    const alreadyDelivered = order.order_status === 'delivered';

    if (!alreadyDelivered) {
      await order.update({ order_status: 'delivered' }, { transaction });

      if (order.delivery_type === 'delivery') {
        const assignment = await DeliveryAssignment.findOne({
          where: { order_id: order.id },
          transaction
        });
        if (assignment) await assignment.update({ status: 'delivered' }, { transaction });
      }
    }

    let pointsToAdd = 0;
    if (!alreadyDelivered) {
      let loyalty = await Loyalty.findOne({
        where: { customer_id: customerId, trader_id: order.trader_id },
        transaction
      });
      if (!loyalty) {
        loyalty = await Loyalty.create(
          { customer_id: customerId, trader_id: order.trader_id, points: 0 },
          { transaction }
        );
      }
      pointsToAdd = LOYALTY_POINTS_PER_ORDER;
      loyalty.points = (loyalty.points || 0) + pointsToAdd;
      loyalty.last_order_date = new Date();
      await loyalty.save({ transaction });
    }

    const pendingNotifs = [];
    try {
      const customer = await User.findByPk(customerId, { transaction });

      if (customer?.referred_by && !alreadyDelivered) {
        const deliveredCount = await Order.count({
          where: { customer_id: customerId, order_status: 'delivered' },
          transaction
        });

        if (deliveredCount === 1) {
          const alreadyRewarded = await ReferralReward.findOne({
            where: {
              referrer_id: customer.referred_by,
              referred_user_id: customerId
            },
            transaction
          });

          if (!alreadyRewarded) {
            const REFERRAL_POINTS = parseInt(process.env.REFERRAL_POINTS || '50', 10);

            await ReferralReward.create(
              {
                referrer_id: customer.referred_by,
                referred_user_id: customerId,
                points_awarded: REFERRAL_POINTS,
                awarded_at: new Date()
              },
              { transaction }
            );

            pendingNotifs.push({ kind: 'referral', userId: customer.referred_by, points: REFERRAL_POINTS });
            pendingNotifs.push({ kind: 'welcome', userId: customerId });
          }
        }
      }
    } catch (refErr) {
      console.warn('Referral reward failed:', refErr.message);
    }

    const orderSnapshot = order.toJSON();
    const traderId = order.trader_id;

    await transaction.commit();

    if (!alreadyDelivered) {
      await events.orderConfirmed(orderSnapshot, traderId);
      if (pointsToAdd > 0) {
        await events.loyaltyPointsEarned(customerId, orderSnapshot.id, pointsToAdd);
      }
    }

    for (const n of pendingNotifs) {
      if (n.kind === 'referral') {
        await events.referralRewardEarned(n.userId, n.points);
      } else if (n.kind === 'welcome') {
        await events.welcomeBonusApplied(n.userId);
      }
    }

    return res.json({
      message: alreadyDelivered ? 'Order already confirmed' : 'Order confirmed successfully',
      order_status: order.order_status,
      points_awarded: pointsToAdd,
    });
  } catch (err) {
    await transaction.rollback();
    console.error('Error confirming order:', err);
    if (!res.headersSent) return res.status(500).json({ error: err.message });
  }
};

/* ─────────────────────────────────────────────────────────────────────
   TRADER: orders & promo management
   ───────────────────────────────────────────────────────────────────── */
exports.getOrders = async (req, res) => {
  try {
    const orders = await Order.findAll({
      where: { trader_id: req.user.id },
      include: [
        { model: User, as: 'customer', attributes: ['id', 'full_name', 'username', 'phone', 'email', 'profile_image'] },
        { model: OrderItem, include: [{ model: Product, attributes: ['id', 'name', 'price', 'images'] }] },
        { model: DeliveryAssignment, include: [{ model: User, as: 'agent', attributes: ['id', 'full_name', 'username'] }] },
        PROMO_INCLUDE
      ],
      order: [['created_at', 'DESC']]
    });
    res.json(orders);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

exports.getTraderOrders = async (req, res) => {
  try {
    const orders = await Order.findAll({
      where: { trader_id: req.user.id },
      include: [
        { model: User, as: 'customer', attributes: ['id', 'full_name', 'username', 'phone', 'email', 'profile_image'] },
        { model: OrderItem, include: [{ model: Product }] },
        { model: DeliveryAssignment, include: [{ model: User, as: 'agent', attributes: ['id', 'full_name', 'username'] }] },
        PROMO_INCLUDE
      ],
      order: [['created_at', 'DESC']]
    });
    res.json(orders);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

exports.getTraderPromoCodes = async (req, res) => {
  try {
    const codes = await PromoCode.findAll({
      where: { trader_id: req.user.id },
      include: [{
        model: PromoCodeUsage,
        as: 'usages',
        attributes: ['id', 'order_id', 'user_id', 'used_at'],
        include: [
          { model: User, as: 'customer', attributes: ['id', 'full_name', 'username'] },
          { model: Order, attributes: ['id', 'final_amount', 'discount_amount'] }
        ]
      }],
      order: [['created_at', 'DESC']]
    });

    const totals = codes.reduce((acc, c) => {
      acc.total_codes += 1;
      if (c.is_active) acc.active_codes += 1;
      acc.total_uses += c.used_count || 0;
      acc.total_discount_given += (c.usages || []).reduce(
        (s, u) => s + parseFloat(u.Order?.discount_amount || 0), 0
      );
      return acc;
    }, { total_codes: 0, active_codes: 0, total_uses: 0, total_discount_given: 0 });

    res.json({ codes, totals });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

exports.getPromoCodeUsages = async (req, res) => {
  try {
    const promo = await PromoCode.findOne({
      where: { id: req.params.id, trader_id: req.user.id },
      include: [{
        model: PromoCodeUsage,
        as: 'usages',
        include: [
          { model: User, as: 'customer', attributes: ['id', 'full_name', 'username', 'phone'] },
          { model: Order, attributes: ['id', 'final_amount', 'discount_amount', 'created_at'] }
        ]
      }]
    });
    if (!promo) return res.status(404).json({ error: 'Promo code not found' });

    res.json({
      id: promo.id,
      code: promo.code,
      discount_type: promo.discount_type,
      discount_value: promo.discount_value,
      used_count: promo.used_count,
      usage_limit: promo.usage_limit,
      audience: promo.audience,
      usages: promo.usages
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};
