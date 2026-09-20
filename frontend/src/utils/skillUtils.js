import { getIconComponent } from './iconMap';

// Single source of truth for canonical category names and their recruiter-facing priority order.
export const SKILL_CATEGORY_ORDER = [
  'Frontend',
  'Backend',
  'Data Analysis',
  'Databases',
  'Tools & Deployment',
];

export const SKILL_CATEGORY_CONFIG = {
  Frontend: { color: '#36454F', emoji: '\u{1F5A5}️' },
  Backend: { color: '#4A5A66', emoji: '⚙️' },
  'Data Analysis': { color: '#C9A227', emoji: '\u{1F4CA}' },
  Databases: { color: '#5F7080', emoji: '\u{1F5C4}️' },
  'Tools & Deployment': { color: '#7D8D99', emoji: '\u{1F6E0}️' },
};

// Preferred ordering inside a category (unlisted skills keep their original relative order at the
// end, via a stable sort).
const CATEGORY_ITEM_ORDER = {
  Frontend: ['React', 'Next.js', 'JavaScript', 'TypeScript', 'HTML5', 'CSS3', 'Tailwind CSS', 'Bootstrap'],
  Backend: [
    'Python', 'Django', 'Django REST Framework', 'FastAPI', 'REST API',
    'JWT', 'JWT / Authentication', 'Authentication', 'Node.js', 'Express',
  ],
};

// Skills stored under a generic/merged web category are split back into Frontend vs Backend by name.
const WEB_CATEGORY_SPLIT = {
  React: 'Frontend',
  'React.js': 'Frontend',
  'Next.js': 'Frontend',
  JavaScript: 'Frontend',
  TypeScript: 'Frontend',
  HTML5: 'Frontend',
  HTML: 'Frontend',
  CSS3: 'Frontend',
  CSS: 'Frontend',
  'Tailwind CSS': 'Frontend',
  Tailwind: 'Frontend',
  Bootstrap: 'Frontend',
  Vite: 'Frontend',
  Redux: 'Frontend',
  'Framer Motion': 'Frontend',
  Python: 'Backend',
  Django: 'Backend',
  'Django REST Framework': 'Backend',
  FastAPI: 'Backend',
  Flask: 'Backend',
  'REST API': 'Backend',
  'REST APIs': 'Backend',
  JWT: 'Backend',
  'JWT / Authentication': 'Backend',
  Authentication: 'Backend',
  'Node.js': 'Backend',
  Express: 'Backend',
  'Express.js': 'Backend',
};

// Categories that no longer stand on their own and are split per skill name instead.
const MERGED_WEB_CATEGORIES = new Set(['Web Development', 'Web Dev', 'Full Stack', 'Development']);

// Maps legacy/raw stored category names to the canonical display name (also covers identity mappings).
const CATEGORY_ALIASES = {
  'Data & Analytics': 'Data Analysis',
  'Data Analytics': 'Data Analysis',
  'Data Analysis': 'Data Analysis',
  Frontend: 'Frontend',
  'Frontend Development': 'Frontend',
  'Front-end': 'Frontend',
  UI: 'Frontend',
  Backend: 'Backend',
  'Backend Development': 'Backend',
  'Back-end': 'Backend',
  API: 'Backend',
  Database: 'Databases',
  Databases: 'Databases',
  'Tools & Cloud': 'Tools & Deployment',
  Tools: 'Tools & Deployment',
  Cloud: 'Tools & Deployment',
  DevOps: 'Tools & Deployment',
  'Tools & Deployment': 'Tools & Deployment',
};

export const SKILL_CATEGORY_OPTIONS = SKILL_CATEGORY_ORDER;

export const normalizeCategoryName = (category, skillName) => {
  if (!category) return WEB_CATEGORY_SPLIT[skillName] || 'Backend';
  if (MERGED_WEB_CATEGORIES.has(category)) return WEB_CATEGORY_SPLIT[skillName] || 'Backend';
  return CATEGORY_ALIASES[category] || category;
};

export const isImageUrl = (value) => {
  return typeof value === 'string' && /^(https?:\/\/|\/)/i.test(value);
};

const formatSkillNameFromUrl = (url) => {
  const fileName = decodeURIComponent((url || '').split('/').pop() || 'skill');
  return fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || 'Skill';
};

export const getSkillCategoryConfig = (category) => {
  const normalizedCategory = normalizeCategoryName(category);
  return SKILL_CATEGORY_CONFIG[normalizedCategory] || SKILL_CATEGORY_CONFIG.Backend;
};

export const normalizeSkillIcon = (iconValue, iconType) => {
  if (iconType === 'image') {
    if (!iconValue) return { iconType: 'image', icon: null };

    if (typeof iconValue === 'object') {
      return {
        iconType: 'image',
        icon: {
          url: iconValue.url || iconValue.secureUrl || '',
          publicId: iconValue.publicId || iconValue.public_id || null,
          filename: iconValue.filename || null,
          cloudinary: iconValue.cloudinary ?? true,
        },
      };
    }

    return {
      iconType: 'image',
      icon: {
        url: iconValue,
        publicId: null,
        filename: null,
        cloudinary: true,
      },
    };
  }

  if (iconType === 'react') {
    return {
      iconType: 'react',
      icon: typeof iconValue === 'string' ? iconValue : iconValue?.name || iconValue?.icon || 'FaCode',
    };
  }

  if (typeof iconValue === 'object' && iconValue) {
    if (iconValue.url || iconValue.publicId || iconValue.public_id) {
      return {
        iconType: 'image',
        icon: {
          url: iconValue.url || iconValue.secureUrl || '',
          publicId: iconValue.publicId || iconValue.public_id || null,
          filename: iconValue.filename || null,
          cloudinary: iconValue.cloudinary ?? true,
        },
      };
    }

    return {
      iconType: 'react',
      icon: iconValue.name || iconValue.icon || 'FaCode',
    };
  }

  if (isImageUrl(iconValue)) {
    return {
      iconType: 'image',
      icon: {
        url: iconValue,
        publicId: null,
        filename: formatSkillNameFromUrl(iconValue),
        cloudinary: false,
      },
    };
  }

  return {
    iconType: 'react',
    icon: typeof iconValue === 'string' && iconValue ? iconValue : 'FaCode',
  };
};

export const normalizeSkillItem = (item, fallbackCategory = 'Backend', fallbackColor = getSkillCategoryConfig('Backend').color) => {
  const normalizedIcon = normalizeSkillIcon(item?.icon ?? item, item?.iconType);
  const itemName = item?.name || item?.label || (normalizedIcon.iconType === 'image' && normalizedIcon.icon?.url ? formatSkillNameFromUrl(normalizedIcon.icon.url) : 'Skill');
  // Name matters here: a skill stored under a merged web category is routed to Frontend or Backend by name.
  const category = normalizeCategoryName(item?.category || fallbackCategory, itemName);
  const categoryConfig = getSkillCategoryConfig(category);

  return {
    name: itemName,
    category,
    color: item?.color || fallbackColor || categoryConfig.color,
    iconType: normalizedIcon.iconType,
    icon: normalizedIcon.icon,
  };
};

// Groups a flat skill list by canonical category, then orders categories by SKILL_CATEGORY_ORDER
// (any unrecognized category is appended at the end rather than dropped).
export const groupSkillsByCategory = (skills = []) => {
  const grouped = new Map();

  skills.forEach((skill) => {
    const normalizedSkill = normalizeSkillItem(skill, skill?.category, skill?.color);
    const category = normalizedSkill.category;

    if (!grouped.has(category)) {
      const categoryConfig = getSkillCategoryConfig(category);
      grouped.set(category, {
        name: category,
        color: categoryConfig.color,
        emoji: categoryConfig.emoji,
        skills: [],
      });
    }

    grouped.get(category).skills.push(normalizedSkill);
  });

  const orderedNames = [
    ...SKILL_CATEGORY_ORDER.filter((name) => grouped.has(name)),
    ...[...grouped.keys()].filter((name) => !SKILL_CATEGORY_ORDER.includes(name)),
  ];

  return orderedNames.map((name) => {
    const category = grouped.get(name);
    const itemOrder = CATEGORY_ITEM_ORDER[name];
    if (!itemOrder) return category;

    const priorityIndex = (skillName) => {
      const idx = itemOrder.indexOf(skillName);
      return idx === -1 ? Infinity : idx;
    };
    return { ...category, skills: [...category.skills].sort((a, b) => priorityIndex(a.name) - priorityIndex(b.name)) };
  });
};

export const serializeSkillItem = (skill) => {
  const normalizedSkill = normalizeSkillItem(skill, skill?.category, skill?.color);

  return {
    name: normalizedSkill.name,
    category: normalizedSkill.category,
    color: normalizedSkill.color,
    iconType: normalizedSkill.iconType,
    icon: normalizedSkill.icon,
  };
};

export const toBackendSkillSections = (skills = []) => {
  return groupSkillsByCategory(skills).map((category) => ({
    category: category.name,
    items: category.skills.map(serializeSkillItem),
  }));
};

export const resolveSkillIconComponent = (skill) => {
  const normalizedSkill = normalizeSkillItem(skill, skill?.category, skill?.color);

  if (normalizedSkill.iconType !== 'react') {
    return null;
  }

  return getIconComponent(normalizedSkill.icon);
};
