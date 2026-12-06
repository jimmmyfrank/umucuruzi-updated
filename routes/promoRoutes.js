// routes/promoRoutes.js
const router = require('express').Router();
const auth = require('../middleware/auth');
const role = require('../middleware/role');

// ✅ Destructure every handler you actually use — nothing else.
const {
  getMyPromoCodes,
  createPromoCode,
  deletePromoCode,
  togglePromoCode,
  validatePromoCode,
  sendPromoCodeToLoyalCustomers,
  sendPromoCodeToAllCustomers,
} = require('../controllers/promoController');

// ─── Fail-fast sanity check ─────────────────────────────────────────
const required = {
  getMyPromoCodes,
  createPromoCode,
  deletePromoCode,
  togglePromoCode,
  validatePromoCode,
  sendPromoCodeToLoyalCustomers,
  sendPromoCodeToAllCustomers,
};
const missing = Object.entries(required)
  .filter(([, fn]) => typeof fn !== 'function')
  .map(([name]) => name);

if (missing.length > 0) {
  console.error(
    '[promoRoutes] ❌ promoController is missing exports:',
    missing.join(', ')
  );
}

// ─── Trader routes ──────────────────────────────────────────────────
router.get('/my',              auth, role('trader'), getMyPromoCodes);
router.post('/',               auth, role('trader'), createPromoCode);
router.delete('/:id',          auth, role('trader'), deletePromoCode);
router.patch('/:id/toggle',    auth, role('trader'), togglePromoCode);

// Send — two audience options
router.post('/:id/send-to-loyal', auth, role('trader'), sendPromoCodeToLoyalCustomers);
router.post('/:id/send-to-all',   auth, role('trader'), sendPromoCodeToAllCustomers);

// ─── Public validation (customer) ──────────────────────────────────
// auth is optional here — if your app sends a token, auth() will still populate req.user.
// Remove `auth` entirely if you want pure public access.
router.get('/validate', auth, validatePromoCode);

module.exports = router;
