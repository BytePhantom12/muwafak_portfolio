# Portfolio Backend API

A Node.js/Express backend API for managing portfolio data with MongoDB Atlas and Cloudinary file storage.

## Features

- RESTful API for portfolio data management
- JWT authentication for admin access
- MongoDB Atlas integration
- **Cloudinary integration for file uploads** (images, PDFs, documents)
- CORS enabled for frontend integration
- Environment-based configuration
- Automatic image optimization and CDN delivery
- Structured request timing logs (`event: "http_request"`) with method, path, status, and duration

## Setup

1. Install dependencies:
```bash
npm install
```

2. Configure environment variables in `.env`:
```
MONGODB_URI=mongodb+srv://username:password@cluster.example.mongodb.net/portfolio
MONGODB_DB_NAME=portfolio
PORT=5000
JWT_SECRET=your_jwt_secret
NODE_ENV=development

# Cloudinary Configuration
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
WEB3FORMS_ACCESS_KEY=your_web3forms_access_key
WEB3FORMS_FROM_NAME=Portfolio
```

3. Test Cloudinary connection:
```bash
npm run test:cloudinary
```

4. Start the server:
```bash
# Development mode with nodemon
npm run dev

# Production mode
npm start
```

## API Endpoints

### Portfolio Routes
- `GET /api/portfolio` - Get portfolio data
- `PUT /api/portfolio` - Update entire portfolio (requires auth)
- `PUT /api/portfolio/section/:section` - Update specific section (requires auth)

### Authentication Routes
- `POST /api/auth/register` - Register new admin user
- `POST /api/auth/login` - Login user
- `GET /api/auth/me` - Get current user info (requires auth)

### Upload Routes (Cloudinary)
- `POST /api/upload` - Upload file to Cloudinary (requires auth)
- `DELETE /api/upload` - Delete a Cloudinary file by `public_id` (requires auth)

#### Upload Example
```javascript
const formData = new FormData();
formData.append('file', fileObject);
formData.append('type', 'image'); // or 'profile', 'project', 'document'

fetch('http://localhost:5000/api/upload', {
  method: 'POST',
  headers: {
    'Authorization': `Bearer ${token}`
  },
  body: formData
});
```

#### Upload Response
```json
{
  "success": true,
  "message": "File uploaded successfully to Cloudinary",
  "data": {
    "url": "https://res.cloudinary.com/dua4vifmt/image/upload/v123/portfolio/images/abc.jpg",
    "filename": "portfolio/images/abc",
    "cloudinary": true
  }
}
```

## Cloudinary Integration

All file uploads are stored on Cloudinary with automatic optimization:

### Features
- ✅ Automatic image compression
- ✅ Format conversion (WebP, AVIF)
- ✅ CDN delivery worldwide
- ✅ Responsive images
- ✅ Max size: 2000x2000px (maintains aspect ratio)

### Supported Files
- **Images:** JPG, JPEG, PNG, GIF, WebP (max 10MB)
- **Documents:** PDF, DOC, DOCX, ODT, RTF, TXT (max 10MB)

### File Organization
```
portfolio/
├── images/      # General images
├── profile/     # Profile pictures
├── projects/    # Project screenshots
└── documents/   # PDFs, CVs, resumes
```

### Testing
```bash
# Test Cloudinary connection
node test-cloudinary.js

# Test upload endpoint
node test-upload-endpoint.js
```

### Performance instrumentation

Every request emits one structured JSON log entry after the response finishes:

```json
{
  "event": "http_request",
  "method": "GET",
  "path": "/api/portfolio",
  "status": 200,
  "durationMs": 42.31,
  "cache": "miss",
  "dbDurationMs": 18.42,
  "serializationDurationMs": 0.41,
  "payloadBytes": 18420
}
```

The log intentionally excludes query strings, request bodies, authorization headers, and personal
data. Use the `durationMs` values from production logs to compare endpoint latency before and after
changes. Portfolio reads include database, serialization, cache, and payload-size measurements.
Upload and CV-download requests include Cloudinary or upstream external-service duration where
applicable.

Contact submissions are persisted before the response is returned. Email notification is then
attempted asynchronously using `WEB3FORMS_ACCESS_KEY`; notification failures are logged separately
and do not make a successfully persisted contact submission appear unsuccessful. The access key is
server-only and must not be placed in frontend environment variables.

### Migration
If you have existing local files, migrate them to Cloudinary:
```bash
node migrate-to-cloudinary.js
```

See `CLOUDINARY_SETUP.md` for detailed documentation.

## Authentication

Include JWT token in Authorization header:
```
Authorization: Bearer your_jwt_token
```

## Database Schema

The portfolio data includes:
- Profile information
- About section
- Skills and tech stack
- Education history
- Work experience
- Projects
- Contact information

## Documentation

- **Cloudinary Setup:** `CLOUDINARY_SETUP.md`
- **Quick Start:** `../CLOUDINARY_QUICK_START.md`
- **Migration Guide:** `../CLOUDINARY_MIGRATION_COMPLETE.md`
