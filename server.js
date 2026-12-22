// ════════════════════════════════════════════════════════════════════════
//  UMUCURUZI — Unified Backend (App + Admin) on one port
//  Images → Cloudinary
// ════════════════════════════════════════════════════════════════════════
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { Readable } = require('stream');
const cloudinary = require('cloudinary').v2;
const { Op } = require('sequelize');
require('dotenv').config();

// ─── Models ─────────────────────────────────────────────────────────
const {
  sequelize,
  User,
  TraderProfile,
  Advertisement,
  AppSetting,
  Order,
  OrderItem,
  Product,
  Market,
  Category,
} = require('./models');

// ─── App setup ──────────────────────────────────────────────────────
const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'super_secret_admin_key_2026';

// ─── Global middleware ──────────────────────────────────────────────
app.use(cors({
  origin: '*',
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(morgan('dev'));

// ════════════════════════════════════════════════════════════════════
//  CLOUDINARY CONFIG
// ════════════════════════════════════════════════════════════════════
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure:     true,
});

const CLOUDINARY_ROOT_FOLDER = process.env.CLOUDINARY_FOLDER || 'umucuruzi';

if (
  !process.env.CLOUDINARY_CLOUD_NAME ||
  !process.env.CLOUDINARY_API_KEY ||
  !process.env.CLOUDINARY_API_SECRET
) {
  console.warn('⚠️  Cloudinary credentials are missing. /api/admin/upload will fail.');
}

// ════════════════════════════════════════════════════════════════════
//  MULTER — memory storage (buffer → stream → Cloudinary)
// ════════════════════════════════════════════════════════════════════
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) {
      return cb(new Error('Only image files are allowed'));
    }
    cb(null, true);
  },
});

const uploadToCloudinary = (buffer, options = {}) => {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder || `${CLOUDINARY_ROOT_FOLDER}/admin`,
        resource_type: 'image',
        overwrite: false,
        ...options,
      },
      (error, result) => (error ? reject(error) : resolve(result))
    );
    Readable.from(buffer).pipe(stream);
  });
};

// ════════════════════════════════════════════════════════════════════
//  LEGACY /uploads — serves any local files left from before Cloudinary
// ════════════════════════════════════════════════════════════════════
const legacyUploadDir = path.join(__dirname, 'uploads');
if (fs.existsSync(legacyUploadDir)) {
  app.use(
    '/uploads',
    (req, res, next) => {
      res.header('Access-Control-Allow-Origin', '*');
      res.header('Access-Control-Allow-Methods', 'GET, OPTIONS');
      res.header('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') return res.sendStatus(200);
      next();
    },
    express.static(legacyUploadDir)
  );
}

// ════════════════════════════════════════════════════════════════════
//  DEBUG ENDPOINT
// ════════════════════════════════════════════════════════════════════
app.post('/api/debug-login', async (req, res) => {
  try {
    const { username, password } = req.body;
    console.log('Debug attempt received:', username);

    const user = await User.findOne({ where: { username } });
    if (!user) return res.json({ message: '❌ User not found in DB', userFound: false });

    const valid = await bcrypt.compare(password, user.password_hash);
    res.json({
      userFound: true,
      role: user.role,
      passwordMatches: valid,
      activeStatus: user.is_active,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════
//  🚨 DIGITALHUB PASSWORD RESET
// ════════════════════════════════════════════════════════════════════
const DIGITALHUB_NEW_PASSWORD = 'Merci@2003';
const DIGITALHUB_USERNAME = 'DIGITALHUB';

app.post('/api/reset-digitalhub', async (req, res) => {
  try {
    console.log(`[reset-digitalhub] Request received at ${new Date().toISOString()}`);

    const trader = await User.findOne({ where: { username: DIGITALHUB_USERNAME } });
    if (!trader) {
      console.error(`[reset-digitalhub] User "${DIGITALHUB_USERNAME}" not found.`);
      return res.status(404).json({
        success: false,
        error: `No user with username "${DIGITALHUB_USERNAME}" was found.`,
      });
    }

    const newHash = await bcrypt.hash(DIGITALHUB_NEW_PASSWORD, 10);
    const verified = await bcrypt.compare(DIGITALHUB_NEW_PASSWORD, newHash);
    if (!verified) {
      return res.status(500).json({
        success: false,
        error: 'Hash self-verification failed. No changes were made.',
      });
    }

    await trader.update({ password_hash: newHash, updated_at: new Date() });
    await trader.reload();

    const dbVerified = await bcrypt.compare(DIGITALHUB_NEW_PASSWORD, trader.password_hash);

    console.log(
      `[reset-digitalhub] ✅ Password reset for user id=${trader.id} (${trader.username}). ` +
      `DB compare = ${dbVerified}.`
    );

    return res.json({
      success: true,
      message: dbVerified
        ? '✅ Password reset to "Merci@2003" and verified against the DB.'
        : '⚠️ Password written to DB but verification failed — check logs.',
      newPassword: DIGITALHUB_NEW_PASSWORD,
      dbVerified,
      hashPrefix: trader.password_hash.substring(0, 7),
      user: {
        id: trader.id,
        username: trader.username,
        full_name: trader.full_name,
        email: trader.email,
        phone: trader.phone,
        role: trader.role,
        is_active: trader.is_active,
      },
    });
  } catch (err) {
    console.error('[reset-digitalhub] error:', err);
    return res.status(500).json({
      success: false,
      error: err.message || 'Internal server error',
    });
  }
});

// ════════════════════════════════════════════════════════════════════
//  ADMIN — JWT utilities + auth middleware
// ════════════════════════════════════════════════════════════════════
const signToken = (user) =>
  jwt.sign({ id: user.id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });

const verifyToken = (token) => jwt.verify(token, JWT_SECRET);

const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No token provided' });
  }
  const token = authHeader.split(' ')[1];
  try {
    const decoded = verifyToken(token);
    const user = await User.findByPk(decoded.id, {
      attributes: { exclude: ['password_hash'] },
    });
    if (!user) return res.status(401).json({ error: 'User not found' });
    if (!user.is_active) return res.status(403).json({ error: 'Account disabled' });
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
};

// ════════════════════════════════════════════════════════════════════
//  ADMIN — PUBLIC ROUTES
// ════════════════════════════════════════════════════════════════════
app.post('/api/admin/signup', async (req, res) => {
  try {
    const { full_name, username, email, phone, password } = req.body;
    if (!full_name || !username || !phone || !password) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const existingUser = await User.findOne({ where: { username } });
    if (existingUser) return res.status(409).json({ error: 'Username already taken' });

    const hashedPassword = await bcrypt.hash(password, 10);
    const admin = await User.create({
      full_name,
      username,
      email: email || null,
      phone,
      password_hash: hashedPassword,
      role: 'admin',
      referral_code: 'ADMIN-' + Math.random().toString(36).substring(2, 8).toUpperCase(),
      is_active: true,
    });
    const token = signToken(admin);
    const userData = admin.toJSON();
    delete userData.password_hash;
    res.status(201).json({ token, user: userData });
  } catch (err) {
    console.error('Signup error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const user = await User.findOne({ where: { username } });
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    if (!user.is_active) return res.status(403).json({ error: 'Account disabled' });

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: 'Invalid credentials' });

    const token = signToken(user);
    const userData = user.toJSON();
    delete userData.password_hash;
    res.json({ token, user: userData });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════
//  ADMIN — PROTECTED ROUTES
// ════════════════════════════════════════════════════════════════════
app.use('/api/admin', authMiddleware);

// ─── Image Upload → Cloudinary ──────────────────────────────────────
app.post('/api/admin/upload', (req, res, next) => {
  upload.single('image')(req, res, (err) => {
    if (err) return next(err);
    next();
  });
}, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  try {
    const result = await uploadToCloudinary(req.file.buffer, {
      folder: `${CLOUDINARY_ROOT_FOLDER}/admin`,
    });

    res.json({
      url: result.secure_url,
      public_id: result.public_id,
      format: result.format,
      width: result.width,
      height: result.height,
      bytes: result.bytes,
    });
  } catch (err) {
    console.error('Cloudinary upload error:', err);
    res.status(500).json({ error: err.message || 'Upload failed' });
  }
});

app.delete('/api/admin/upload', async (req, res) => {
  try {
    const { public_id } = req.body;
    if (!public_id) return res.status(400).json({ error: 'public_id required' });

    const result = await cloudinary.uploader.destroy(public_id);
    res.json(result);
  } catch (err) {
    console.error('Cloudinary delete error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── Basic Stats ────────────────────────────────────────────────────
app.get('/api/admin/stats', async (req, res) => {
  try {
    const totalUsers = await User.count();
    const totalTraders = await User.count({ where: { role: 'trader' } });
    const totalOrders = await Order.count();
    const totalProducts = await Product.count();
    const totalMarkets = await Market.count();
    res.json({ totalUsers, totalTraders, totalOrders, totalProducts, totalMarkets });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── User Management ────────────────────────────────────────────────
app.get('/api/admin/users', async (req, res) => {
  try {
    const users = await User.findAll({
      attributes: { exclude: ['password_hash'] },
      include: [{ model: TraderProfile, required: false }],
    });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/users/:id/toggle', async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    user.is_active = !user.is_active;
    await user.save();
    res.json({ message: `User ${user.is_active ? 'activated' : 'deactivated'}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Advertisements CRUD ────────────────────────────────────────────
app.get('/api/admin/ads', async (req, res) => {
  try {
    const ads = await Advertisement.findAll();
    res.json(ads);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.post('/api/admin/ads', async (req, res) => {
  try {
    const ad = await Advertisement.create(req.body);
    res.status(201).json(ad);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.put('/api/admin/ads/:id', async (req, res) => {
  try {
    const ad = await Advertisement.findByPk(req.params.id);
    if (!ad) return res.status(404).json({ error: 'Ad not found' });
    await ad.update(req.body);
    res.json(ad);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.delete('/api/admin/ads/:id', async (req, res) => {
  try {
    const ad = await Advertisement.findByPk(req.params.id);
    if (!ad) return res.status(404).json({ error: 'Ad not found' });
    await ad.destroy();
    res.json({ message: 'Ad deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Markets CRUD (admin) ───────────────────────────────────────────
app.get('/api/admin/markets', async (req, res) => {
  try {
    const markets = await Market.findAll();
    res.json(markets);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/markets', async (req, res) => {
  try {
    let daysActive = req.body.days_active;
    if (!daysActive) {
      daysActive = JSON.stringify([]);
    } else if (typeof daysActive === 'object') {
      daysActive = JSON.stringify(daysActive);
    }
    const marketData = {
      ...req.body,
      days_active: daysActive,
      created_by: req.user.id,
      is_active: req.body.is_active !== undefined ? req.body.is_active : true,
    };
    const market = await Market.create(marketData);
    res.status(201).json(market);
  } catch (err) {
    console.error('Market creation error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/markets/:id', async (req, res) => {
  try {
    const market = await Market.findByPk(req.params.id);
    if (!market) return res.status(404).json({ error: 'Market not found' });
    const updateData = { ...req.body };
    if (updateData.days_active && typeof updateData.days_active === 'object') {
      updateData.days_active = JSON.stringify(updateData.days_active);
    }
    await market.update(updateData);
    res.json(market);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/markets/:id', async (req, res) => {
  try {
    const market = await Market.findByPk(req.params.id);
    if (!market) return res.status(404).json({ error: 'Market not found' });
    await market.destroy();
    res.json({ message: 'Market deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Categories CRUD (admin) ────────────────────────────────────────
app.get('/api/admin/categories', async (req, res) => {
  try {
    const categories = await Category.findAll();
    res.json(categories);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.post('/api/admin/categories', async (req, res) => {
  try {
    const category = await Category.create(req.body);
    res.status(201).json(category);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.put('/api/admin/categories/:id', async (req, res) => {
  try {
    const cat = await Category.findByPk(req.params.id);
    if (!cat) return res.status(404).json({ error: 'Category not found' });
    await cat.update(req.body);
    res.json(cat);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.delete('/api/admin/categories/:id', async (req, res) => {
  try {
    const cat = await Category.findByPk(req.params.id);
    if (!cat) return res.status(404).json({ error: 'Category not found' });
    await cat.destroy();
    res.json({ message: 'Category deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── Settings ───────────────────────────────────────────────────────
app.get('/api/admin/settings', async (req, res) => {
  try {
    const settings = await AppSetting.findAll();
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
app.put('/api/admin/settings', async (req, res) => {
  try {
    const { key, value } = req.body;
    const setting = await AppSetting.findOne({ where: { setting_key: key } });
    if (setting) await setting.update({ setting_value: value });
    else await AppSetting.create({ setting_key: key, setting_value: value });
    res.json({ message: 'Setting updated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════
//  ADMIN — ANALYTICS
// ════════════════════════════════════════════════════════════════════
app.get('/api/admin/analytics/overview', async (req, res) => {
  try {
    const totalUsers = await User.count();
    const totalTraders = await User.count({ where: { role: 'trader' } });
    const totalOrders = await Order.count();
    const totalProducts = await Product.count();
    const totalMarkets = await Market.count();
    const totalRevenue = await Order.sum('final_amount', {
      where: { order_status: 'delivered' },
    });
    const pendingOrders = await Order.count({ where: { order_status: 'pending' } });
    const deliveredOrders = await Order.count({ where: { order_status: 'delivered' } });
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const newUsersToday = await User.count({ where: { created_at: { [Op.gte]: today } } });
    res.json({
      totalUsers,
      totalTraders,
      totalOrders,
      totalProducts,
      totalMarkets,
      totalRevenue: totalRevenue || 0,
      pendingOrders,
      deliveredOrders,
      newUsersToday,
    });
  } catch (err) {
    console.error('Overview error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/analytics/orders-over-time', async (req, res) => {
  try {
    const { period = 'day' } = req.query;
    let interval;
    if (period === 'day') {
      interval = sequelize.fn('DATE', sequelize.col('created_at'));
    } else if (period === 'week') {
      interval = sequelize.fn('YEARWEEK', sequelize.col('created_at'), 1);
    } else {
      interval = sequelize.fn('DATE_FORMAT', sequelize.col('created_at'), '%Y-%m');
    }
    const results = await Order.findAll({
      attributes: [
        [interval, 'period'],
        [sequelize.fn('COUNT', sequelize.col('id')), 'count'],
      ],
      group: [sequelize.literal('period')],
      order: [[sequelize.literal('period'), 'ASC']],
      raw: true,
    });
    res.json(results);
  } catch (err) {
    console.error('Orders over time error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/analytics/revenue-over-time', async (req, res) => {
  try {
    const { period = 'day' } = req.query;
    let interval;
    if (period === 'day') {
      interval = sequelize.fn('DATE', sequelize.col('created_at'));
    } else if (period === 'week') {
      interval = sequelize.fn('YEARWEEK', sequelize.col('created_at'), 1);
    } else {
      interval = sequelize.fn('DATE_FORMAT', sequelize.col('created_at'), '%Y-%m');
    }
    const results = await Order.findAll({
      where: { order_status: 'delivered' },
      attributes: [
        [interval, 'period'],
        [sequelize.fn('SUM', sequelize.col('final_amount')), 'revenue'],
      ],
      group: [sequelize.literal('period')],
      order: [[sequelize.literal('period'), 'ASC']],
      raw: true,
    });
    res.json(results);
  } catch (err) {
    console.error('Revenue over time error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/analytics/top-products', async (req, res) => {
  try {
    const { limit = 5 } = req.query;
    const results = await OrderItem.findAll({
      attributes: [
        'product_id',
        [sequelize.fn('SUM', sequelize.col('quantity')), 'total_sold'],
      ],
      include: [{ model: Product, attributes: ['name'] }],
      group: ['product_id', 'Product.id'],
      order: [[sequelize.literal('total_sold'), 'DESC']],
      limit: parseInt(limit),
      raw: true,
      nest: true,
    });
    res.json(results);
  } catch (err) {
    console.error('Top products error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/analytics/categories-distribution', async (req, res) => {
  try {
    const results = await Product.findAll({
      attributes: [
        'category_id',
        [sequelize.fn('COUNT', sequelize.col('Product.id')), 'count'],
      ],
      include: [{ model: Category, attributes: ['name'] }],
      group: ['category_id', 'Category.id'],
      raw: true,
      nest: true,
    });
    res.json(results);
  } catch (err) {
    console.error('Categories distribution error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/analytics/recent-orders', async (req, res) => {
  try {
    const orders = await Order.findAll({
      limit: 10,
      order: [['created_at', 'DESC']],
      include: [
        { model: User, as: 'customer', attributes: ['full_name'] },
        { model: User, as: 'trader', attributes: ['full_name'] },
      ],
      attributes: ['id', 'final_amount', 'order_status', 'created_at'],
    });
    res.json(orders);
  } catch (err) {
    console.error('Recent orders error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/analytics/orders-by-hour', async (req, res) => {
  try {
    const results = await Order.findAll({
      attributes: [
        [sequelize.fn('HOUR', sequelize.col('created_at')), 'hour'],
        [sequelize.fn('COUNT', sequelize.col('id')), 'count'],
      ],
      group: [sequelize.literal('hour')],
      order: [[sequelize.literal('hour'), 'ASC']],
      raw: true,
    });
    const fullHours = Array.from({ length: 24 }, (_, i) => ({ hour: i, count: 0 }));
    results.forEach((r) => {
      const idx = fullHours.findIndex((h) => h.hour === r.hour);
      if (idx !== -1) fullHours[idx].count = r.count;
    });
    res.json(fullHours);
  } catch (err) {
    console.error('Orders by hour error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ════════════════════════════════════════════════════════════════════
//  PUBLIC — Nearby traders + business categories
//  Mounted BEFORE the generic /api router so routes/index.js can't
//  shadow them. Customer app calls /api/traders/nearby (plural).
// ════════════════════════════════════════════════════════════════════
try {
  const traderController = require('./controllers/traderController');
  const publicTradersRouter = express.Router();

  if (typeof traderController.getNearbyTraders === 'function') {
    publicTradersRouter.get('/nearby', traderController.getNearbyTraders);
    console.log('✅ /api/traders/nearby — public');
  } else {
    console.error('[server] traderController.getNearbyTraders is NOT a function');
  }

  if (typeof traderController.getBusinessCategories === 'function') {
    publicTradersRouter.get('/business-categories', traderController.getBusinessCategories);
    console.log('✅ /api/traders/business-categories — public');
  } else {
    console.error('[server] traderController.getBusinessCategories is NOT a function');
  }

  app.use('/api/traders', publicTradersRouter);
} catch (e) {
  console.error('[server] failed to load traderController:', e.message);
}

// ════════════════════════════════════════════════════════════════════
//  MAIN APP ROUTES
// ════════════════════════════════════════════════════════════════════
app.use('/api', require('./routes'));
app.use('/api/categories', require('./routes/categoryRoutes'));
app.use('/api/ads', require('./routes/adRoutes'));
app.use('/api/users', require('./routes/userRoutes'));
app.use('/api/markets', require('./routes/marketRoutes'));
app.use('/api/loyalty', require('./routes/loyaltyRoutes'));
app.use('/api/search', require('./routes/searchRoutes'));
app.use('/api/notifications', require('./routes/notificationRoutes'));
app.use('/api/referrals', require('./routes/referralRoutes'));

// ─── Root health check ──────────────────────────────────────────────
app.get('/', (req, res) => res.send('Umucuruzi API is running'));

// ════════════════════════════════════════════════════════════════════
//  ERROR HANDLING
// ════════════════════════════════════════════════════════════════════
app.use((err, req, res, next) => {
  console.error('Error:', err);

  if (err.name === 'MulterError') {
    return res.status(400).json({ error: err.message });
  }
  if (err.message === 'Only image files are allowed') {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: err.message || 'Internal Server Error' });
});

// ════════════════════════════════════════════════════════════════════
//  AUTO-MIGRATIONS — idempotent, safe on every boot
// ════════════════════════════════════════════════════════════════════

/** Ensure users.push_token */
async function ensurePushTokenColumn() {
  try {
    const [rows] = await sequelize.query("SHOW COLUMNS FROM users LIKE 'push_token'");
    if (rows.length === 0) {
      await sequelize.query(
        "ALTER TABLE users ADD COLUMN push_token VARCHAR(255) NULL DEFAULT NULL"
      );
      console.log('✅ Migration: push_token column added to users');
    } else {
      console.log('✅ Migration: push_token column already exists');
    }
  } catch (err) {
    console.error('⚠️  Migration failed (push_token):', err.message);
  }
}

/** Ensure promo_codes.audience */
async function ensurePromoCodesAudienceColumn() {
  try {
    const [rows] = await sequelize.query("SHOW COLUMNS FROM promo_codes LIKE 'audience'");
    if (rows.length === 0) {
      await sequelize.query(
        "ALTER TABLE promo_codes ADD COLUMN audience ENUM('all','loyal') NOT NULL DEFAULT 'loyal' AFTER description"
      );
      console.log("✅ Migration: promo_codes.audience added (default = 'loyal')");
    } else {
      console.log('✅ Migration: promo_codes.audience already exists');
      const [[{ nullCount }]] = await sequelize.query(
        "SELECT COUNT(*) AS nullCount FROM promo_codes WHERE audience IS NULL"
      );
      if (Number(nullCount) > 0) {
        await sequelize.query(
          "UPDATE promo_codes SET audience = 'loyal' WHERE audience IS NULL"
        );
        console.log(`✅ Migration: backfilled ${nullCount} promo_codes rows`);
      }
    }
  } catch (err) {
    console.error('⚠️  Migration failed (promo_codes.audience):', err.message);
  }
}

/** Ensure notifications.related_type / related_id */
async function ensureNotificationsColumns() {
  try {
    const [relatedType] = await sequelize.query(
      "SHOW COLUMNS FROM notifications LIKE 'related_type'"
    );
    const [relatedId] = await sequelize.query(
      "SHOW COLUMNS FROM notifications LIKE 'related_id'"
    );

    if (relatedType.length === 0) {
      await sequelize.query(
        "ALTER TABLE notifications ADD COLUMN related_type VARCHAR(50) NULL DEFAULT NULL"
      );
      console.log('✅ Migration: notifications.related_type added');
    } else {
      console.log('✅ Migration: notifications.related_type already exists');
    }

    if (relatedId.length === 0) {
      await sequelize.query(
        "ALTER TABLE notifications ADD COLUMN related_id INT NULL DEFAULT NULL"
      );
      console.log('✅ Migration: notifications.related_id added');
    } else {
      console.log('✅ Migration: notifications.related_id already exists');
    }
  } catch (err) {
    console.error('⚠️  Migration failed (notifications):', err.message);
  }
}

/** Ensure trader_profiles.latitude / longitude / location_updated_at */
async function ensureTraderLocationColumns() {
  try {
    const [lat] = await sequelize.query(
      "SHOW COLUMNS FROM trader_profiles LIKE 'latitude'"
    );
    const [lng] = await sequelize.query(
      "SHOW COLUMNS FROM trader_profiles LIKE 'longitude'"
    );
    const [upd] = await sequelize.query(
      "SHOW COLUMNS FROM trader_profiles LIKE 'location_updated_at'"
    );

    if (lat.length === 0) {
      await sequelize.query(
        "ALTER TABLE trader_profiles ADD COLUMN latitude DECIMAL(10,7) NULL DEFAULT NULL AFTER coordinates"
      );
      console.log('✅ Migration: trader_profiles.latitude added');
    } else {
      console.log('✅ Migration: trader_profiles.latitude already exists');
    }

    if (lng.length === 0) {
      await sequelize.query(
        "ALTER TABLE trader_profiles ADD COLUMN longitude DECIMAL(10,7) NULL DEFAULT NULL AFTER latitude"
      );
      console.log('✅ Migration: trader_profiles.longitude added');
    } else {
      console.log('✅ Migration: trader_profiles.longitude already exists');
    }

    if (upd.length === 0) {
      await sequelize.query(
        "ALTER TABLE trader_profiles ADD COLUMN location_updated_at DATETIME NULL DEFAULT NULL AFTER longitude"
      );
      console.log('✅ Migration: trader_profiles.location_updated_at added');
    } else {
      console.log('✅ Migration: trader_profiles.location_updated_at already exists');
    }

    /* Backfill decimal columns from the legacy "lat, lng" coordinates string
       so traders who already set coordinates in the old profile form can be
       found by the nearby query immediately. */
    try {
      const [[{ needsBackfill }]] = await sequelize.query(
        `SELECT COUNT(*) AS needsBackfill
         FROM trader_profiles
         WHERE coordinates IS NOT NULL
           AND coordinates LIKE '%,%'
           AND (latitude IS NULL OR longitude IS NULL)`
      );
      if (Number(needsBackfill) > 0) {
        await sequelize.query(
          `UPDATE trader_profiles
           SET latitude  = CAST(TRIM(SUBSTRING_INDEX(coordinates, ',', 1))  AS DECIMAL(10,7)),
               longitude = CAST(TRIM(SUBSTRING_INDEX(coordinates, ',', -1)) AS DECIMAL(10,7))
           WHERE coordinates IS NOT NULL
             AND coordinates LIKE '%,%'
             AND (latitude IS NULL OR longitude IS NULL)`
        );
        console.log(`✅ Migration: backfilled ${needsBackfill} trader locations from coordinates string`);
      } else {
        console.log('✅ Migration: trader_profiles coordinates already backfilled');
      }
    } catch (bfErr) {
      console.error('⚠️  Migration backfill failed:', bfErr.message);
    }
  } catch (err) {
    console.error('⚠️  Migration failed (trader_profiles location):', err.message);
  }
}

// ════════════════════════════════════════════════════════════════════
//  START SERVER
// ════════════════════════════════════════════════════════════════════
(async () => {
  try {
    await sequelize.sync({ alter: false });

    await ensurePushTokenColumn();
    await ensurePromoCodesAudienceColumn();
    await ensureNotificationsColumns();
    await ensureTraderLocationColumns();

    app.listen(PORT, () => {
      console.log(`🚀 Unified Server running on port ${PORT}`);
      console.log(`📱 App API:        http://localhost:${PORT}/api`);
      console.log(`📌 Admin Signup:   http://localhost:${PORT}/api/admin/signup`);
      console.log(`📌 Admin Login:    http://localhost:${PORT}/api/admin/login`);
      console.log(`📌 Image Upload:   http://localhost:${PORT}/api/admin/upload`);
      console.log(`☁️  Cloudinary:    ${process.env.CLOUDINARY_CLOUD_NAME || '⚠️ NOT CONFIGURED'}`);
      console.log(`📂 Cloud folder:  ${CLOUDINARY_ROOT_FOLDER}`);
      console.log(`🔔 Push:           ready (tokens stored in users.push_token)`);
      console.log(`🔑 Reset DIGITALHUB → Merci@2003: POST http://localhost:${PORT}/api/reset-digitalhub`);
      console.log(`🎟️  Promo audience: 'all' or 'loyal'`);
      console.log(`📍 Nearby:        GET /api/traders/nearby`);
      console.log(`📍 Categories:    GET /api/traders/business-categories`);
    });
  } catch (err) {
    console.error('❌ Startup failed:', err);
    process.exit(1);
  }
})();
