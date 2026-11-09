// Cloudinary serves whatever was uploaded unless the URL asks for something smaller. Project
// screenshots and profile photos are stored at full resolution but painted into boxes a few
// hundred pixels wide, so every page load has been downloading several times the bytes it needs.
// Injecting a transformation segment into the delivery URL fixes that without re-uploading
// anything — Cloudinary renders and caches each variant on first request.

// Matches the delivery-URL segment transformations go into: .../image/upload/<here>/v123/public_id.
// Deliberately image-only: `raw` holds the CV, and asking Cloudinary to re-encode a PDF as an
// image would corrupt the download.
const UPLOAD_SEGMENT = /\/image\/upload\//;

const isCloudinaryUrl = (url) =>
  typeof url === 'string' && /^https:\/\/res\.cloudinary\.com\//.test(url) && UPLOAD_SEGMENT.test(url);

// Cloudinary transformation keys. Matching against the real list rather than a loose `xx_` pattern
// matters: a public id like `cv_files/doc` would otherwise look like a transformation.
const TRANSFORM_KEYS = new Set([
  'w', 'h', 'c', 'f', 'q', 'g', 'e', 'dpr', 'ar', 'b', 'bo', 'r', 'o', 'x', 'y', 'z',
  't', 'l', 'u', 'fl', 'a', 'd', 'co', 'p', 'if', 'vc', 'br', 'du', 'so', 'eo',
]);

// True when the URL already carries a transformation (an admin-pasted URL, or one we built
// earlier). Re-transforming would stack segments and could double-scale the image.
const hasTransformation = (url) => {
  const afterUpload = url.split(UPLOAD_SEGMENT)[1] || '';
  const firstSegment = afterUpload.split('/')[0] || '';
  if (!firstSegment) return false;
  // A transformation is comma-separated key_value pairs, and every key must be a known one.
  return firstSegment.split(',').every((part) => {
    const key = part.split('_')[0];
    return part.includes('_') && TRANSFORM_KEYS.has(key);
  });
};

/**
 * Returns a Cloudinary delivery URL scaled and re-encoded for how the image is actually displayed.
 * Non-Cloudinary values (local files, data URIs, legacy /uploads paths) are returned untouched.
 *
 * @param {string} url      Stored image URL.
 * @param {object} options
 * @param {number} options.width   Target CSS width in pixels; the URL requests 2x for retina.
 * @param {string} options.crop    Cloudinary crop mode — 'fill' to match a fixed box, 'limit' to
 *                                 scale down without cropping.
 * @param {string} options.gravity Focal point when cropping.
 */
export const cloudinaryUrl = (url, { width, crop = 'limit', gravity } = {}) => {
  if (!isCloudinaryUrl(url) || hasTransformation(url)) return url;

  const transforms = [
    'f_auto', // WebP/AVIF when the browser supports it
    'q_auto', // per-image quality, usually a large saving on screenshots
  ];
  // Request 2x the CSS size so the image still looks sharp on high-density screens. dpr_auto would
  // be cleaner, but it varies the response per device and defeats CDN caching for a small site.
  if (width) transforms.push(`w_${Math.round(width * 2)}`, `c_${crop}`);
  if (gravity) transforms.push(`g_${gravity}`);

  return url.replace(UPLOAD_SEGMENT, (match) => `${match}${transforms.join(',')}/`);
};

export const cloudinarySrcSet = (url, { widths, crop = 'limit', gravity } = {}) => {
  if (!isCloudinaryUrl(url) || !Array.isArray(widths) || widths.length === 0) return undefined;

  return widths
    .filter((width) => Number.isFinite(width) && width > 0)
    .map((width) => `${cloudinaryUrl(url, { width, crop, gravity })} ${Math.round(width * 2)}w`)
    .join(', ');
};

// Widths used across the site, kept here so the numbers stay next to the layout they belong to.
export const IMAGE_SIZES = {
  projectCard: 600,   // 16/9 card in a 3-column grid
  projectModal: 880,  // modal hero image
  heroPortrait: 280,  // circular profile ring
  aboutPortrait: 360, // about-section portrait
  certLogo: 44,       // small square logo
  skillIcon: 44,      // skill row icon
  adminThumb: 200,    // admin preview thumbnails
};
