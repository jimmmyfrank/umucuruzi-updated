// middleware/upload.js  —  Cloudinary-backed
const cloudinary = require('cloudinary').v2;
const multer = require('multer');
const { Readable } = require('stream');
const path = require('path');

// ─── Configure Cloudinary ───────────────────────────────────────────
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
  secure:     true,
});

const ROOT_FOLDER = process.env.CLOUDINARY_FOLDER || 'umucuruzi';

// ─── Memory storage (buffer → streamed to Cloudinary) ───────────────
const storage = multer.memoryStorage();

// ─── Permissive filter (kept from your original) ────────────────────
const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const allowedExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp', '.tiff', '.heic', '.heif'];

  if (allowedExtensions.includes(ext)) return cb(null, true);

  const imageMimeTypes = ['image/', 'application/octet-stream', 'text/plain'];
  const isImageMime = imageMimeTypes.some(
    (type) => file.mimetype && file.mimetype.includes(type)
  );
  if (isImageMime) return cb(null, true);

  if (ext && ext.length > 0) return cb(null, true);

  cb(new Error(`Only image files are allowed. Received: ${file.mimetype || 'unknown'}`));
};

// ─── Multer instance (unchanged public API) ─────────────────────────
const upload = multer({
  storage,
  limits: {
    fileSize: 30 * 1024 * 1024,   // 30 MB per file
    fieldNameSize: 1000,
    fieldSize: 20 * 1024 * 1024,
  },
  fileFilter,
});

// ─── Cloudinary upload helper ───────────────────────────────────────
//    Usage:
//      const { secure_url, public_id } = await upload.uploadToCloudinary(req.file.buffer);
//      const { secure_url } = await upload.uploadToCloudinary(req.file.buffer, { folder: 'umucuruzi/products' });
const uploadToCloudinary = (buffer, options = {}) => {
  if (!buffer) return Promise.reject(new Error('No buffer provided to uploadToCloudinary'));

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: options.folder || ROOT_FOLDER,
        resource_type: 'auto',          // handles png/jpg/webp/heic automatically
        overwrite: false,
        // transformation: [{ quality: 'auto', fetch_format: 'auto' }],  // optional optimization
        ...options,
      },
      (error, result) => (error ? reject(error) : resolve(result))
    );
    Readable.from(buffer).pipe(stream);
  });
};

// ─── Cloudinary delete helper (for when admin deletes a resource) ───
const deleteFromCloudinary = async (publicId) => {
  if (!publicId) return null;
  return cloudinary.uploader.destroy(publicId);
};

// ─── Preserve existing export shape + attach helpers ────────────────
//    Route files can keep doing:  const upload = require('../middleware/upload')
//    and also:                    const { uploadToCloudinary } = require('../middleware/upload')
upload.uploadToCloudinary   = uploadToCloudinary;
upload.deleteFromCloudinary = deleteFromCloudinary;
upload.cloudinary           = cloudinary;
upload.ROOT_FOLDER          = ROOT_FOLDER;

module.exports = upload;
