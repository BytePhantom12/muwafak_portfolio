export const PROJECT_CATEGORIES = ['Data Analytics', 'Backend', 'Full Stack'];

// The saved category order, cleaned up: unknown or repeated entries dropped, and any category
// missing from it appended in the default order, so every category always has a place.
export const resolveCategoryOrder = (saved) => {
  const valid = (Array.isArray(saved) ? saved : []).filter(
    (category, index, list) => PROJECT_CATEGORIES.includes(category) && list.indexOf(category) === index
  );
  return [...valid, ...PROJECT_CATEGORIES.filter((category) => !valid.includes(category))];
};

// Explicitly prioritized featured projects lead; all others retain category ordering.
// Within a category, featured projects come
// first, then the rest keep their saved order (Array.prototype.sort is stable).
export const featuredPriority = (project) =>
  project?.isFeatured && Number.isSafeInteger(project.featuredPriority) && project.featuredPriority > 0
    ? project.featuredPriority : null;

export const sortProjectsByCategory = (projects, categoryOrder) => {
  const rank = new Map(resolveCategoryOrder(categoryOrder).map((category, index) => [category, index]));
  return [...projects].sort((a, b) => {
    const priorityA = featuredPriority(a);
    const priorityB = featuredPriority(b);
    if (priorityA !== priorityB) {
      if (priorityA === null) return 1;
      if (priorityB === null) return -1;
      return priorityA - priorityB;
    }
    const firstRank = (project) => Math.min(...normalizeProjectCategories(project).map(category => rank.get(category) ?? rank.size));
    const byCategory = firstRank(a) - firstRank(b);
    if (byCategory !== 0) return byCategory;
    return Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured));
  });
};

const FRONTEND_TECH_HINTS = ['react', 'next.js', 'nextjs', 'javascript', 'html', 'html5', 'css', 'css3', 'tailwind css', 'tailwindcss'];
const BACKEND_TECH_HINTS = ['node.js', 'nodejs', 'express', 'django', 'fastapi', 'flask', 'mongodb', 'mongoose', 'postgresql', 'mysql', 'rest api', 'jwt'];
const ANALYTICS_TECH_HINTS = ['pandas', 'numpy', 'matplotlib', 'scikit-learn', 'tensorflow', 'pytorch', 'power bi', 'excel', 'jupyter', 'plotly', 'seaborn', 'sql'];

// Best-effort category for projects saved before the category field existed — display-only, never persisted.
const inferProjectCategory = (technologies = []) => {
  const techList = technologies.map((tech) => String(tech).toLowerCase());
  const hasFrontend = techList.some((tech) => FRONTEND_TECH_HINTS.includes(tech));
  const hasBackend = techList.some((tech) => BACKEND_TECH_HINTS.includes(tech));
  const hasAnalytics = techList.some((tech) => ANALYTICS_TECH_HINTS.includes(tech));

  if (hasAnalytics && !hasBackend) return 'Data Analytics';
  if (hasFrontend && hasBackend) return 'Full Stack';
  if (hasBackend) return 'Backend';
  return 'Full Stack';
};

// New records can belong to multiple categories. Older records remain readable without migration.
export const normalizeProjectCategories = (project) => {
  const categories = [...new Set((Array.isArray(project?.categories) ? project.categories : [])
    .filter(category => PROJECT_CATEGORIES.includes(category)))];
  return categories.length ? categories : [
    PROJECT_CATEGORIES.includes(project?.category)
      ? project.category
      : inferProjectCategory(Array.isArray(project?.technologies) ? project.technologies : [])
  ];
};

export const normalizeProjectCategory = (project) => normalizeProjectCategories(project)[0];

export const projectMatchesCategory = (project, category) =>
  category === 'All' || normalizeProjectCategories(project).includes(category);
