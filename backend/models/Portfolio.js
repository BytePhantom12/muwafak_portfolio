const mongoose = require('mongoose');

const cloudinaryImageSchema = new mongoose.Schema({
  secure_url: { type: String, default: null },
  public_id: { type: String, default: null },
  width: { type: Number, default: null },
  height: { type: Number, default: null },
  format: { type: String, default: null }
}, { _id: false });

const skillItemSchema = new mongoose.Schema({
  name: { type: String, required: false },
  category: { type: String, required: false },
  color: String,
  iconType: { type: String, enum: ['react', 'image'], required: false },
  icon: mongoose.Schema.Types.Mixed
}, { _id: false });

const PROJECT_CATEGORIES = ['Data Analytics', 'Backend', 'Full Stack'];

const portfolioSchema = new mongoose.Schema({
  profile: {
    name: { type: String, required: false },
    title: { type: String, required: false },
    bio: { type: String, required: false },
    email: { type: String, required: false },
    phone: String,
    location: String,
    languages: String,
    availability: String,
    profileImage: { type: cloudinaryImageSchema, default: () => ({}) }, // Hero (circle)
    // About section (rectangle). Unset means the About section reuses profileImage.
    aboutImage: { type: cloudinaryImageSchema, default: null },
    resume: String
  },
  
  about: {
    introHeading: String,
    introHeadingHighlight: String,
    introDescription: String,
    yearsOfExperience: Number,
    projectsDone: Number,
    location: String,
    role: String,
    education: String,
    languages: String,
    description: { type: String, required: false },
    highlights: [String]
  },
  
  skills: [{
    category: { type: String, required: false },
    items: [skillItemSchema]
  }],
  
  education: [{
    institution: { type: String, required: false },
    degree: { type: String, required: false },
    field: String,
    startDate: Date,
    endDate: Date,
    description: String,
    gpa: String
  }],
  
  experience: [{
    company: { type: String, required: false },
    position: { type: String, required: false },
    startDate: { type: Date, required: false },
    endDate: Date,
    current: { type: Boolean, default: false },
    description: String,
    technologies: [String]
  }],
  
  projects: [{
    title: { type: String, required: false },
    description: { type: String, required: false },
    // Keep the legacy primary category for old clients and existing documents.
    category: { type: String, enum: PROJECT_CATEGORIES, required: false },
    categories: {
      type: [{ type: String, enum: PROJECT_CATEGORIES }],
      default: undefined,
      validate: {
        validator: (values) => values == null || (values.length > 0 && values.length === new Set(values).size),
        message: 'Select at least one unique project category'
      }
    },
    image: { type: cloudinaryImageSchema, default: () => ({}) },
    technologies: [String],
    features: [String],
    liveUrl: String,
    githubUrl: String,
    featured: { type: Boolean, default: false },
    // Optional global ordering for highlighted projects; legacy featured behavior is unchanged.
    featuredPriority: {
      type: Number,
      min: 1,
      validate: {
        validator: (value) => value == null || Number.isSafeInteger(value),
        message: 'Featured priority must be a positive whole number'
      }
    },
    caseStudy: {
      problem: { type: String, trim: true },
      approach: { type: String, trim: true },
      results: { type: String, trim: true },
      individualContribution: { type: String, trim: true },
      evidenceUrl: {
        type: String, trim: true,
        validate: {
          validator: (value) => {
            if (!value) return true;
            try { return ['https:', 'http:'].includes(new URL(value).protocol); }
            catch { return false; }
          },
          message: 'Evidence URL must be an HTTP or HTTPS link'
        }
      }
    }
  }],

  // Order in which project categories are listed on the public site (set in Admin → Projects).
  projectCategoryOrder: [{ type: String, enum: ['Data Analytics', 'Backend', 'Full Stack'] }],

  certifications: [{
    title: { type: String, required: false },
    issuer: { type: String, required: false },
    issueDate: { type: Date, required: false },
    credentialUrl: String,
    credentialId: String,
    skills: [String],
    image: { type: cloudinaryImageSchema, default: () => ({}) }
  }],
  
  contact: {
    email: { type: String, required: false },
    phone: String,
    social: {
      linkedin: String,
      github: String,
      twitter: String,
      website: String,
      facebook: String,
      whatsapp: String
    }
  },

  socials: [mongoose.Schema.Types.Mixed],

  typingPhrases: [String],

  statistics: mongoose.Schema.Types.Mixed
}, {
  timestamps: true
});

module.exports = mongoose.model('Portfolio', portfolioSchema);
