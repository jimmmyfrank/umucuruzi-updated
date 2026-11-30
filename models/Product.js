module.exports = (sequelize, DataTypes) => {
  const Product = sequelize.define(
    'Product',
    {
      trader_id: { type: DataTypes.INTEGER, allowNull: false },
      category_id: DataTypes.INTEGER,
      name: { type: DataTypes.STRING(100), allowNull: false },
      description: DataTypes.TEXT,
      price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
      images: { type: DataTypes.JSON, defaultValue: [] },

      // ✅ Free-text stock: "5", "10 sacks", "20 pieces", "Available on request"
      stock_quantity: {
        type: DataTypes.STRING(100),
        allowNull: true,
        defaultValue: '0',
      },

      is_active: { type: DataTypes.BOOLEAN, defaultValue: true },

      // ✅ Virtual helper: TRUE if there is stock available
      in_stock: {
        type: DataTypes.VIRTUAL,
        get() {
          const raw = this.getDataValue('stock_quantity');
          return isInStockValue(raw);
        },
      },
    },
    {
      tableName: 'products',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  );

  // ✅ Instance method — callable from code: `product.isInStock()`
  Product.prototype.isInStock = function () {
    return isInStockValue(this.stock_quantity);
  };

  return Product;
};

/**
 * Safe stock-checker that works with any free-text value.
 *
 * Returns TRUE for:  "5", "10 sacks", "20 pieces", "available", "yes"
 * Returns FALSE for: null, undefined, "", "0", "none", "no", "out of stock"
 */
function isInStockValue(raw) {
  if (raw === null || raw === undefined) return false;

  const s = String(raw).trim().toLowerCase();
  if (!s) return false;
  if (['0', 'none', 'no', 'out of stock', 'out-of-stock', 'nil'].includes(s)) {
    return false;
  }

  // If it starts with a number → trust the number
  const num = parseFloat(s);
  if (!isNaN(num)) return num > 0;

  // Otherwise (e.g. "available on request") → assume in stock
  return true;
}
