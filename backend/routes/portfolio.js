const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Portfolio = require('../models/Portfolio');
const auth = require('../middleware/auth');
const { cloudinary, deleteFromCloudinary } = require('../config/cloudinary');
const crypto = require('crypto');
const { getCached, setCached, invalidateCache, TTL_MS } = require('../config/portfolioCache');
const { recordSerialization } = require('../config/requestMetrics');
const { calculateYearsOfExperience } = require('../utils/experienceDuration');

const EDITABLE_SECTIONS = new Set([
  'profile', 'about', 'skills', 'education', 'experience', 'projects', 'projectCategoryOrder',
  'certifications', 'contact', 'socials', 'typingPhrases', 'statistics'
]);

router.param('id', (req, res, next, id) => {
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ message: 'Invalid project ID' });
  }
  return next();
});

/**
 * @openapi
 * /api/portfolio:
 *   get:
 *     tags:
 *       - Portfolio
 *     summary: Get portfolio data
 *     responses:
 *       "200":
 *         description: Portfolio returned successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 profile:
 *                   type: object
 *                 about:
 *                   type: object
 *                 skills:
 *                   type: array
 *                   items:
 *                     type: object
 *                 education:
 *                   type: array
 *                   items:
 *                     type: object
 *                 experience:
 *                   type: array
 *                   items:
 *                     type: object
 *                 projects:
 *                   type: array
 *                   items:
 *                     type: object
 *                 contact:
 *                   type: object
 *       "500":
 *         description: Server error
 */
const MAX_AGE_SECONDS = Math.floor(TTL_MS / 1000);

// Serves the cached copy when one is warm, otherwise reads MongoDB and caches the result.
// `skipCache` is how the admin panel forces a read-through straight after saving an edit.
// Database time is recorded centrally (config/requestMetrics.js), so it is not timed again here.
const loadPortfolioPayload = async (skipCache = false) => {
  const hit = skipCache ? null : getCached();
  if (hit) return { ...hit, fromCache: true };

  // lean() skips Mongoose document hydration. This document nests skills, projects, experience,
  // education and certifications, so hydrating every subdocument is the bulk of the request time
  // and buys nothing here — the handler only serializes the result.
  let portfolio = await Portfolio.findOne().lean();

  if (!portfolio) {
    // No portfolio document yet — create an empty one. MongoDB is the only
    // source of truth; real content is entered through /admin.
    portfolio = (await new Portfolio().save()).toObject();
  }

  const serializationStartedAt = performance.now();
  const payload = JSON.stringify(portfolio);
  recordSerialization(performance.now() - serializationStartedAt);
  const etag = `W/"${crypto.createHash('sha1').update(payload).digest('base64')}"`;
  setCached(payload, etag);
  return {
    payload,
    etag,
    fromCache: false,
  };
};

// GET /api/portfolio - Get portfolio data
router.get('/', async (req, res) => {
  try {
    // The admin panel appends ?fresh=1 after a save so it never reads its own stale write.
    const bypassCache = req.query.fresh !== undefined;
    const { payload, etag, fromCache, storedAt } = await loadPortfolioPayload(bypassCache);
    // In-process cache only. `bypass` is a deliberate ?fresh=1 read, not a miss; CDN hits never
    // reach the function, so they never appear in these logs at all.
    res.locals.performance = { cache: bypassCache ? 'bypass' : (fromCache ? 'hit' : 'miss') };
    if (fromCache) res.locals.performance.cacheAgeMs = Date.now() - storedAt;

    res.setHeader('ETag', etag);
    if (bypassCache) {
      res.setHeader('Cache-Control', 'no-store');
    } else {
      // max-age covers the browser, s-maxage the CDN — a hit at the edge serves the page with no
      // function invocation and no database round trip at all. stale-while-revalidate lets both
      // paint instantly from cache while refreshing in the background. Both windows match the
      // in-process TTL, so every layer goes stale on the same schedule.
      res.setHeader(
        'Cache-Control',
        `public, max-age=${MAX_AGE_SECONDS}, s-maxage=${MAX_AGE_SECONDS}, stale-while-revalidate=300`
      );
    }

    // The body is unchanged since the client last saw it — send headers only.
    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.send(payload);
  } catch (error) {
    console.error('Error fetching portfolio:', error);
    return res.status(500).json({ message: 'Server error' });
  }
});

// GET /api/portfolio/cv/download - Download the current CV with a usable filename
router.get(['/cv/download', '/cv/download/:downloadName'], async (req, res) => {
  try {
    const portfolio = await Portfolio.findOne().select('profile.resume profile.name').lean();
    const resumeUrl = portfolio?.profile?.resume;
    if (!resumeUrl || typeof resumeUrl !== 'string') {
      return res.status(404).json({ message: 'CV not found' });
    }

    const parsedUrl = new URL(resumeUrl);
    if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'res.cloudinary.com') {
      return res.status(400).json({ message: 'Invalid CV URL' });
    }

    const externalStartedAt = process.hrtime.bigint();
    let upstream = await fetch(parsedUrl);
    if (upstream.status === 401 || upstream.status === 403) {
      const publicIdMatch = parsedUrl.pathname.match(/\/raw\/upload\/v\d+\/(.+)$/);
      const publicId = publicIdMatch?.[1];
      if (!publicId) return res.status(502).json({ message: 'CV download is unavailable' });

      const resource = await cloudinary.api.resource(publicId, { resource_type: 'raw' });
      const signedUrl = cloudinary.utils.private_download_url(publicId, resource.format || '', {
        resource_type: 'raw',
        type: 'upload',
        expires_at: Math.floor(Date.now() / 1000) + 60,
      });
      upstream = await fetch(signedUrl);
    }
    res.locals.performance = {
      ...(res.locals.performance || {}),
      externalDurationMs: Number((Number(process.hrtime.bigint() - externalStartedAt) / 1e6).toFixed(2)),
    };
    if (!upstream.ok) {
      return res.status(502).json({ message: 'CV download is unavailable' });
    }

    const fileBuffer = Buffer.from(await upstream.arrayBuffer());
    let extension = parsedUrl.pathname.match(/\.(pdf|doc|docx|odt|rtf|txt)$/i)?.[1]?.toLowerCase();
    if (!extension && fileBuffer.subarray(0, 4).toString() === '%PDF') extension = 'pdf';
    if (!extension && fileBuffer.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) extension = 'doc';
    if (!extension && fileBuffer.subarray(0, 2).toString() === 'PK') extension = 'docx';
    if (!extension && fileBuffer.subarray(0, 5).toString() === '{\\rtf') extension = 'rtf';
    if (!extension) extension = 'txt';

    const contentTypes = {
      pdf: 'application/pdf',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      odt: 'application/vnd.oasis.opendocument.text',
      rtf: 'application/rtf',
      txt: 'text/plain',
    };
    const safeName = (portfolio.profile?.name || 'portfolio').replace(/[^a-zA-Z0-9_-]+/g, '-');
    res.setHeader('Content-Type', contentTypes[extension]);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}-CV.${extension}"`);
    res.setHeader('Content-Length', fileBuffer.length);
    return res.send(fileBuffer);
  } catch (error) {
    console.error('CV download error:', error.message);
    return res.status(500).json({ message: 'CV download failed' });
  }
});

/**
 * @openapi
 * /api/portfolio:
 *   put:
 *     tags:
 *       - Portfolio
 *     summary: Update portfolio data
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Partial or complete portfolio object matching the stored portfolio schema.
 *             properties:
 *               profile:
 *                 type: object
 *               about:
 *                 type: object
 *               skills:
 *                 type: array
 *                 items:
 *                   type: object
 *               education:
 *                 type: array
 *                 items:
 *                   type: object
 *               experience:
 *                 type: array
 *                 items:
 *                   type: object
 *               projects:
 *                 type: array
 *                 items:
 *                   type: object
 *               contact:
 *                 type: object
 *     responses:
 *       "200":
 *         description: Portfolio updated successfully
 *       "401":
 *         description: No token or invalid token
 *       "500":
 *         description: Server error
 */
// PUT /api/portfolio - Update portfolio data (protected)
router.put('/', auth, async (req, res) => {
  try {
    let portfolio = await Portfolio.findOne();
    const PROFILE_IMAGE_FIELDS = ['profileImage', 'aboutImage'];
    const oldImageIds = PROFILE_IMAGE_FIELDS
      .map((field) => portfolio?.profile?.[field]?.public_id)
      .filter(Boolean);

    // A removed photo can arrive as "" from older admin builds; these fields are embedded image
    // objects, so store "no image" as null instead of failing the whole save.
    if (req.body?.profile && typeof req.body.profile === 'object') {
      PROFILE_IMAGE_FIELDS.forEach((field) => {
        if (field in req.body.profile && !req.body.profile[field]) req.body.profile[field] = null;
      });
    }

    if (!portfolio) {
      portfolio = new Portfolio(req.body);
    } else {
      // Deep merge to preserve existing data
      Object.keys(req.body).forEach(key => {
        if (typeof req.body[key] === 'object' && !Array.isArray(req.body[key]) && req.body[key] !== null) {
          portfolio[key] = { ...portfolio[key], ...req.body[key] };
        } else {
          portfolio[key] = req.body[key];
        }
      });
    }

    if (portfolio.about) {
      portfolio.about.yearsOfExperience = calculateYearsOfExperience(portfolio.experience);
    }
    
    await portfolio.save();
    invalidateCache();

    // Delete replaced profile/about images from Cloudinary, unless something still uses them
    // (the other profile image slot, or a project).
    const stillUsedIds = new Set([
      ...PROFILE_IMAGE_FIELDS.map((field) => portfolio.profile?.[field]?.public_id),
      ...portfolio.projects.map((project) => project.image?.public_id),
    ].filter(Boolean));
    for (const oldId of new Set(oldImageIds)) {
      if (stillUsedIds.has(oldId)) continue;
      try {
        await deleteFromCloudinary(oldId, 'image');
      } catch (cloudinaryErr) {
        console.error(`Old profile image cleanup failed (${oldId}):`, cloudinaryErr.message);
      }
    }
    res.json(portfolio);
  } catch (error) {
    console.error('Error updating portfolio:', error);
    res.status(500).json({ 
      message: error.name === 'ValidationError' ? 'Invalid portfolio data' : 'Server error'
    });
  }
});

/**
 * @openapi
 * /api/portfolio/section/{section}:
 *   put:
 *     tags:
 *       - Portfolio
 *     summary: Update a specific portfolio section
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: section
 *         required: true
 *         schema:
 *           type: string
 *         description: Portfolio section key such as profile, about, skills, education, experience, projects, or contact.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             description: Section payload matching the selected section.
 *     responses:
 *       "200":
 *         description: Section updated successfully
 *       "400":
 *         description: Invalid section
 *       "404":
 *         description: Portfolio not found
 *       "401":
 *         description: No token or invalid token
 *       "500":
 *         description: Server error
 */
// PUT /api/portfolio/section/:section - Update specific section
router.put('/section/:section', auth, async (req, res) => {
  try {
    const { section } = req.params;
    const updateData = req.body;
    
    let portfolio = await Portfolio.findOne();
    if (!portfolio) {
      return res.status(404).json({ message: 'Portfolio not found' });
    }
    
    // Validate section exists in schema
    if (!EDITABLE_SECTIONS.has(section)) {
      return res.status(400).json({ message: `Invalid section: ${section}` });
    }
    
    portfolio[section] = updateData;
    if (section === 'experience') {
      if (!portfolio.about) portfolio.about = {};
      portfolio.about.yearsOfExperience = calculateYearsOfExperience(portfolio.experience);
    }
    await portfolio.save();
    invalidateCache();
    
    res.json(portfolio);
  } catch (error) {
    console.error('Error updating section:', error);
    res.status(500).json({ 
      message: error.name === 'ValidationError' ? 'Invalid section data' : 'Server error'
    });
  }
});

/**
 * @openapi
 * /api/portfolio/projects:
 *   post:
 *     tags:
 *       - Portfolio
 *     summary: Add a new project
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       "201":
 *         description: Project created successfully
 */
// POST /api/portfolio/projects - Add new project
router.post('/projects', auth, async (req, res) => {
  try {
    const projectData = req.body;
    let portfolio = await Portfolio.findOne();
    if (!portfolio) {
      return res.status(404).json({ message: 'Portfolio not found' });
    }
    
    // Add validation to prevent duplicate project IDs
    if (projectData._id && portfolio.projects.some(p => p._id.toString() === projectData._id.toString())) {
      return res.status(400).json({ message: 'Duplicate project ID detected' });
    }
    
    portfolio.projects.push(projectData);
    await portfolio.save();
    invalidateCache();
    
    const newProject = portfolio.projects[portfolio.projects.length - 1];
    res.status(201).json({ message: 'Project created successfully', project: newProject, projects: portfolio.projects });
  } catch (error) {
    console.error('Error creating project:', error);
    res.status(error.name === 'ValidationError' ? 400 : 500).json({
      message: error.name === 'ValidationError' ? 'Invalid project data' : 'Server error'
    });
  }
});

/**
 * @openapi
 * /api/portfolio/projects/{id}:
 *   put:
 *     tags:
 *       - Portfolio
 *     summary: Update a specific project
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       "200":
 *         description: Project updated successfully
 */
// PUT /api/portfolio/projects/:id - Update a specific project
router.put('/projects/:id', auth, async (req, res) => {
  try {
    const { id } = req.params;
    const updatedData = req.body;
    
    let portfolio = await Portfolio.findOne();
    if (!portfolio) {
      return res.status(404).json({ message: 'Portfolio not found' });
    }
    
    const project = portfolio.projects.id(id);
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    // If the image is replaced, delete the OLD Cloudinary image for that project only
    const oldPublicId = project.image?.public_id;
    const newPublicId = updatedData.image?.public_id;

    const oldImageIsShared = oldPublicId && portfolio.projects.some(
      p => p._id.toString() !== id && p.image?.public_id === oldPublicId
    );

    // Update project fields
    project.set(updatedData);
    await portfolio.save();
    invalidateCache();

    // Delete only after MongoDB safely references the replacement.
    if (oldPublicId && oldPublicId !== newPublicId && !oldImageIsShared) {
      try {
        await deleteFromCloudinary(oldPublicId, 'image');
      } catch (cloudinaryErr) {
        console.error(`Old project image cleanup failed (${oldPublicId}):`, cloudinaryErr.message);
      }
    }
    
    res.json({ message: 'Project updated successfully', project, projects: portfolio.projects });
  } catch (error) {
    console.error('Error updating project:', error);
    res.status(error.name === 'ValidationError' ? 400 : 500).json({
      message: error.name === 'ValidationError' ? 'Invalid project data' : 'Server error'
    });
  }
});

/**
 * @openapi
 * /api/portfolio/projects/{id}:
 *   delete:
 *     tags:
 *       - Portfolio
 *     summary: Delete a specific project
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       "200":
 *         description: Project deleted successfully
 */
// DELETE /api/portfolio/projects/:id - Delete a specific project
router.delete('/projects/:id', auth, async (req, res) => {
  try {
    const { id } = req.params;
    
    let portfolio = await Portfolio.findOne();
    if (!portfolio) {
      return res.status(404).json({ message: 'Portfolio not found' });
    }
    
    const project = portfolio.projects.id(id);
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const publicId = project.image?.public_id;
    const imageIsShared = publicId && portfolio.projects.some(
      p => p._id.toString() !== id && p.image?.public_id === publicId
    );

    // Remove subdocument
    project.deleteOne();
    await portfolio.save();
    invalidateCache();

    if (publicId && !imageIsShared) {
      try {
        await deleteFromCloudinary(publicId, 'image');
      } catch (cloudinaryErr) {
        console.error(`Deleted project image cleanup failed (${publicId}):`, cloudinaryErr.message);
      }
    }
    
    res.json({ message: 'Project deleted successfully', projects: portfolio.projects });
  } catch (error) {
    console.error('Error deleting project:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
