// controllers/productController.js
const {
  Product,
  Category,
  User,
  TraderProfile,
  Review,
  Notification,
} = require('../models');
const { Op } = require('sequelize');

/* ═══════════════════════════════════════════════════════════════
   Notification helpers
   Self-contained — use your existing models + sendPushNotification.
   ═══════════════════════════════════════════════════════════════ */

const _parseImages = (images) => {
  if (!images) return [];
  if (Array.isArray(images)) return images;
  if (typeof images === 'string') {
    try {
      const parsed = JSON.parse(images);
      if (Array.isArray(parsed)) return parsed;
      if (typeof parsed === 'string') return [parsed];
    } catch {
      return [images];
    }
  }
  return [];
};

const _fmtPrice = (n) => {
  const num = parseFloat(String(n ?? '0'));
  return isNaN(num)
    ? '0'
    : num.toLocaleString('en-US', { maximumFractionDigits: 2 });
};

const _getTraderShopName = async (traderId) => {
  try {
    const trader = await User.findByPk(traderId, {
      attributes: ['id', 'full_name', 'username'],
      include: [{ model: TraderProfile, attributes: ['shop_name'] }],
    });
    return (
      trader?.TraderProfile?.shop_name ||
      trader?.full_name ||
      trader?.username ||
      'A shop'
    );
  } catch {
    return 'A shop';
  }
};

/**
 * Notify every active customer that a trader created or updated a product.
 * @param {{ action: 'created'|'updated', product: any, traderId: number }} opts
 */
const notifyCustomersProductChanged = async ({ action, product, traderId }) => {
  if (!product) return { sentTo: 0 };
  try {
    const shopName = await _getTraderShopName(traderId);
    const productId = product.id;
    const productName = product.name || 'New product';
    const price = _fmtPrice(product.price);
    const description = (product.description || '').trim();
    const images = _parseImages(product.images);

    const isCreated = action === 'created';
    const emoji = isCreated ? '🆕' : '🔄';
    const verb = isCreated ? 'added a new product' : 'updated a product';
    const title = `${emoji} ${shopName} ${verb}`;

    const shortDesc =
      description.length > 140
        ? description.slice(0, 137).trim() + '…'
        : description;

    const lines = [
      `Shop: ${shopName}`,
      `Product: ${productName}`,
      `Price: ${price} RWF`,
    ];
    if (shortDesc) lines.push(`About: ${shortDesc}`);
    lines.push(`View: /product/${productId}`);
    const message = lines.join('\n');

    const customers = await User.findAll({
      attributes: ['id'],
      where: { role: 'customer', is_active: true },
      raw: true,
    });
    const customerIds = customers.map((c) => c.id);
    if (customerIds.length === 0) return { sentTo: 0 };

    await Notification.bulkCreate(
      customerIds.map((customerId) => ({
        user_id: customerId,
        type: 'push',
        title,
        message,
        related_type: 'product',
        related_id: productId,
        is_read: false,
        created_at: new Date(),
      })),
    );

    try {
      const { sendPushNotification } = require('../utils/sendPushNotification');
      const payload = {
        related_type: 'product',
        related_id: productId,
        url: `/product/${productId}`,
        action,
        product: {
          id: productId,
          name: productName,
          price: Number(product.price) || 0,
          description,
          images,
          trader_id: traderId,
          shop_name: shopName,
        },
      };
      for (const customerId of customerIds) {
        await sendPushNotification(customerId, title, message, payload);
      }
    } catch (pushErr) {
      console.warn('[product-notify] push failed:', pushErr.message);
    }

    return { sentTo: customerIds.length };
  } catch (err) {
    console.warn('[product-notify] failed:', err.message);
    return { sentTo: 0, error: err.message };
  }
};

/**
 * Notify every active customer that a product was removed.
 * @param {{ product: any, traderId: number }} opts
 */
const notifyCustomersProductRemoved = async ({ product, traderId }) => {
  if (!product) return { sentTo: 0 };
  try {
    const shopName = await _getTraderShopName(traderId);
    const productName = product.name || 'A product';

    const title = `🗑️ ${shopName} removed a product`;
    const message =
      `${productName} is no longer available at ${shopName}. ` +
      `Tap to browse other products from this shop.`;

    const customers = await User.findAll({
      attributes: ['id'],
      where: { role: 'customer', is_active: true },
      raw: true,
    });
    const customerIds = customers.map((c) => c.id);
    if (customerIds.length === 0) return { sentTo: 0 };

    await Notification.bulkCreate(
      customerIds.map((customerId) => ({
        user_id: customerId,
        type: 'push',
        title,
        message,
        related_type: 'trader',
        related_id: traderId,
        is_read: false,
        created_at: new Date(),
      })),
    );

    try {
      const { sendPushNotification } = require('../utils/sendPushNotification');
      for (const customerId of customerIds) {
        await sendPushNotification(customerId, title, message, {
          related_type: 'trader',
          related_id: traderId,
          url: `/trader/${traderId}`,
        });
      }
    } catch (pushErr) {
      console.warn('[product-notify] push failed:', pushErr.message);
    }

    return { sentTo: customerIds.length };
  } catch (err) {
    console.warn('[product-notify] failed:', err.message);
    return { sentTo: 0, error: err.message };
  }
};

exports.notifyCustomersProductChanged = notifyCustomersProductChanged;
exports.notifyCustomersProductRemoved = notifyCustomersProductRemoved;

/* ═══════════════════════════════════════════════════════════════
   Existing list/detail handlers — unchanged
   ═══════════════════════════════════════════════════════════════ */

exports.getAllProducts = async (req, res) => {
  try {
    const { category, trader, search, limit = 20, offset = 0 } = req.query;
    const where = { is_active: true };
    if (category) where.category_id = category;
    if (trader) where.trader_id = trader;
    if (search) {
      where[Op.or] = [
        { name: { [Op.like]: `%${search}%` } },
        { description: { [Op.like]: `%${search}%` } },
      ];
    }
    const products = await Product.findAndCountAll({
      where,
      include: [
        { model: Category },
        {
          model: User,
          as: 'trader',
          attributes: ['id', 'full_name', 'username', 'phone'],
          include: [
            {
              model: TraderProfile,
              attributes: ['shop_name', 'district', 'sector'],
            },
          ],
        },
      ],
      limit: parseInt(limit),
      offset: parseInt(offset),
      order: [['created_at', 'DESC']],
    });
    res.json({
      products: products.rows,
      total: products.count,
      limit: parseInt(limit),
      offset: parseInt(offset),
    });
  } catch (err) {
    console.error('Error fetching products:', err);
    res.status(500).json({ error: err.message });
  }
};

exports.getProductById = async (req, res) => {
  try {
    const product = await Product.findOne({
      where: { id: req.params.id, is_active: true },
      include: [
        { model: Category },
        {
          model: User,
          as: 'trader',
          attributes: ['id', 'full_name', 'username', 'phone'],
          include: [
            {
              model: TraderProfile,
              attributes: [
                'shop_name',
                'district',
                'sector',
                'description',
                'coordinates',
              ],
            },
          ],
        },
        {
          model: Review,
          as: 'Reviews',
          attributes: ['rating', 'comment', 'created_at'],
          include: [
            { model: User, as: 'customer', attributes: ['full_name'] },
          ],
        },
      ],
    });
    if (!product) return res.status(404).json({ error: 'Product not found' });
    const reviews = product.Reviews || [];
    const avgRating = reviews.length
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
      : 0;
    res.json({ ...product.toJSON(), avgRating });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};

exports.getProductsByTrader = async (req, res) => {
  try {
    const traderId = req.params.traderId;
    const products = await Product.findAll({
      where: { trader_id: traderId, is_active: true },
      include: [Category],
    });
    res.json(products);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

/* ═══════════════════════════════════════════════════════════════
   Create / Update / Delete with customer notifications
   (add these if they aren't already in this file — if they are,
   just paste the two notify(...) lines into your existing handlers)
   ═══════════════════════════════════════════════════════════════ */

exports.createProduct = async (req, res) => {
  try {
    const {
      name,
      description,
      price,
      category_id,
      stock_quantity = 0,
      images,
    } = req.body;

    if (!name || !price) {
      return res.status(400).json({ error: 'Name and price are required' });
    }

    const imageArray = Array.isArray(images)
      ? images
      : typeof images === 'string'
        ? JSON.parse(images)
        : [];

    const product = await Product.create({
      trader_id: req.user.id,
      category_id: category_id || null,
      name,
      description: description || null,
      price,
      images: imageArray,
      stock_quantity,
      is_active: true,
    });

    // 🔔 Notify all active customers — full product info
    notifyCustomersProductChanged({
      action: 'created',
      product,
      traderId: req.user.id,
    }).catch((e) =>
      console.warn('[product] notify failed on create:', e.message),
    );

    res.status(201).json(product);
  } catch (err) {
    console.error('createProduct error:', err);
    res.status(500).json({ error: err.message });
  }
};

exports.updateProduct = async (req, res) => {
  try {
    const product = await Product.findOne({
      where: { id: req.params.id, trader_id: req.user.id },
    });
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const {
      name,
      description,
      price,
      category_id,
      stock_quantity,
      images,
      is_active,
    } = req.body;

    const updates = {};
    if (name !== undefined) updates.name = name;
    if (description !== undefined) updates.description = description;
    if (price !== undefined) updates.price = price;
    if (category_id !== undefined) updates.category_id = category_id;
    if (stock_quantity !== undefined) updates.stock_quantity = stock_quantity;
    if (is_active !== undefined) updates.is_active = is_active;
    if (images !== undefined) {
      updates.images = Array.isArray(images)
        ? images
        : typeof images === 'string'
          ? JSON.parse(images)
          : [];
    }

    await product.update(updates);

    // Reload so notification carries the freshest fields
    const fresh = await Product.findByPk(product.id);

    // 🔔 Notify all active customers — full updated product info
    notifyCustomersProductChanged({
      action: 'updated',
      product: fresh,
      traderId: req.user.id,
    }).catch((e) =>
      console.warn('[product] notify failed on update:', e.message),
    );

    res.json(fresh);
  } catch (err) {
    console.error('updateProduct error:', err);
    res.status(500).json({ error: err.message });
  }
};

exports.deleteProduct = async (req, res) => {
  try {
    const product = await Product.findOne({
      where: { id: req.params.id, trader_id: req.user.id },
    });
    if (!product) return res.status(404).json({ error: 'Product not found' });

    const snapshot = product.toJSON();

    await product.destroy();

    // 🔔 Notify all active customers that the product was removed
    notifyCustomersProductRemoved({
      product: snapshot,
      traderId: req.user.id,
    }).catch((e) =>
      console.warn('[product] notify failed on delete:', e.message),
    );

    res.json({ message: 'Product deleted' });
  } catch (err) {
    console.error('deleteProduct error:', err);
    res.status(500).json({ error: err.message });
  }
};
