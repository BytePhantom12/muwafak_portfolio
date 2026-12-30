import React, { createContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { portfolioAPI } from '../services/api';
import { groupSkillsByCategory } from '../utils/skillUtils';
import { normalizeProjectCategory, normalizeProjectCategories } from '../utils/projectCategory';
import { normalizeCaseStudy } from '../utils/projectCaseStudy';
import { calculateYearsOfExperience } from '../utils/experienceDuration';

const EMPTY_PORTFOLIO_DATA = {
  name: '',
  role: '',
  typingPhrases: [],
  heroDescription: '',
  cvUrl: '',
  profile: {},
  about: { yearsOfExperience: 0, projectsDone: 0, highlights: [] },
  socials: [],
  contact: {},
  skillCategories: [],
  projects: [],
  projectCategoryOrder: [],
  experience: [],
  education: [],
  certifications: [],
};

const extractPublicId = (value) => {
  if (!value) return null;
  if (typeof value === 'string') return value;
  return value.public_id || value.publicId || null;
};

const buildSocialLinks = (dbData) => {
  const dbSocials = dbData?.socials;
  if (Array.isArray(dbSocials) && dbSocials.length > 0) {
    return dbSocials;
  }

  const social = dbData?.contact?.social;
  if (!social) {
    return [];
  }

  return [
    { id: 'github', label: 'GitHub', href: social.github || '', icon: 'FaGithub' },
    { id: 'linkedin', label: 'LinkedIn', href: social.linkedin || '', icon: 'FaLinkedinIn' },
    { id: 'facebook', label: 'Facebook', href: social.facebook || '', icon: 'FaFacebookF' },
    { id: 'whatsapp', label: 'WhatsApp', href: social.whatsapp || '', icon: 'FaWhatsapp' },
  ];
};

// Transform database data to match frontend format
const transformPortfolioData = (dbData) => {
  const source = dbData || {};
  const experience = Array.isArray(source.experience) ? source.experience : [];
  const yearsOfExperience = calculateYearsOfExperience(experience);

  return {
    // Hero
    name: source.profile?.name || '',
    role: source.profile?.title || '',
    typingPhrases: source.typingPhrases || [],
    heroDescription: source.profile?.bio || '',
    cvUrl: source.profile?.resume || '',

    // Profile
    profile: {
      name: source.profile?.name || '',
      title: source.profile?.title || '',
      profileImage: source.profile?.profileImage || null,
      profileImagePublicId: extractPublicId(source.profile?.profileImage),
      aboutImage: source.profile?.aboutImage || null,
      email: source.profile?.email || source.contact?.email || '',
      location: source.profile?.location || '',
      languages: source.profile?.languages || '',
      availability: source.profile?.availability || '',
    },

    // About
    about: {
      introHeading: source.about?.introHeading || source.profile?.title || '',
      introHeadingHighlight: source.about?.introHeadingHighlight || '',
      introDescription: source.about?.introDescription || source.about?.description || '',
      yearsOfExperience,
      projectsDone: source.about?.projectsDone ?? (source.projects?.length || 0),
      location: source.about?.location || source.profile?.location || '',
      role: source.about?.role || source.profile?.title || '',
      education: source.about?.education || source.education?.[0]?.degree || '',
      languages: source.about?.languages || source.profile?.languages || '',
      highlights: source.about?.highlights || [],
    },

    // Social Links
    socials: buildSocialLinks(source),

    // Contact
    contact: {
      email: source.contact?.email || '',
      phone: source.contact?.phone || '',
      location: source.profile?.location || source.contact?.location || '',
    },

    // Skills - normalize legacy category names, merge duplicates, and order by recruiter priority
    // (Data & Analytics + Backend Development first — see SKILL_CATEGORY_ORDER for the single source of truth).
    skillCategories: groupSkillsByCategory(
      (source.skills || []).flatMap((skillCategory) => {
        // Kept raw: groupSkillsByCategory normalizes per skill, so merged web categories can still
        // be split into Frontend/Backend by skill name.
        const categoryName = skillCategory.category || skillCategory.name;
        const rawItems = skillCategory.items || skillCategory.skills || [];
        return rawItems.map((item) => ({ ...item, category: item?.category || categoryName }));
      })
    ).filter((category) => category.skills.length > 0),

    // Projects - Transform from database format
    projects: (source.projects || []).map((project, index) => ({
      _id: project._id || null,
      id: project._id || index + 1,
      title: project.title,
      description: project.description,
      category: normalizeProjectCategory(project),
      categories: normalizeProjectCategories(project),
      gradientStart: '#36454F',
      gradientEnd: '#242E35',
      accentColor: project.featured ? '#36454F' : '#64748B',
      tags: Array.isArray(project.technologies) ? project.technologies.join(', ') : (project.technologies || ''),
      features: Array.isArray(project.features) ? project.features : [],
      githubUrl: project.githubUrl || '',
      liveUrl: project.liveUrl || '',
      image: project.image && typeof project.image === 'object' ? {
        secure_url: project.image.secure_url || null,
        public_id: project.image.public_id || null,
        width: project.image.width || null,
        height: project.image.height || null,
        format: project.image.format || null
      } : (project.image || null),
      imagePublicId: extractPublicId(project.image),
      emoji: '🚀',
      isFeatured: project.featured || false,
      featuredPriority: project.featuredPriority ?? null,
      caseStudy: normalizeCaseStudy(project.caseStudy),
    })),
    projectCategoryOrder: Array.isArray(source.projectCategoryOrder) ? source.projectCategoryOrder : [],

    experience,
    education: Array.isArray(source.education) ? source.education : [],
    certifications: Array.isArray(source.certifications) ? source.certifications : [],
  };
};

const deepMerge = (target, partial) => {
  if (typeof target !== 'object' || target === null) return partial;
  if (typeof partial !== 'object' || partial === null) return partial;
  if (Array.isArray(partial)) return partial;

  return Object.keys({ ...target, ...partial }).reduce((memo, key) => {
    if (
      key in target &&
      key in partial &&
      typeof target[key] === 'object' &&
      target[key] !== null &&
      !Array.isArray(target[key]) &&
      typeof partial[key] === 'object' &&
      partial[key] !== null &&
      !Array.isArray(partial[key])
    ) {
      memo[key] = deepMerge(target[key], partial[key]);
    } else if (key in partial) {
      memo[key] = partial[key];
    } else {
      memo[key] = target[key];
    }
    return memo;
  }, {});
};

const SNAPSHOT_KEY = 'portfolio_snapshot';
// Bump when the transformed shape changes, so a stale snapshot from an older build is discarded
// rather than rendered against components that no longer understand it.
const SNAPSHOT_VERSION = 3;

const readSnapshot = () => {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const data = parsed?.__v === SNAPSHOT_VERSION ? parsed.data : null;
    // Guard against a half-written or pre-versioned snapshot.
    return data && Array.isArray(data.projects) && Array.isArray(data.skillCategories) ? data : null;
  } catch {
    return null;
  }
};

const writeSnapshot = (data) => {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ __v: SNAPSHOT_VERSION, data }));
  } catch { /* quota or private mode — the snapshot is only an optimization */ }
};

// Context
export const PortfolioContext = createContext(null);

export const PortfolioProvider = ({ children }) => {
  // Paint from the last known good copy immediately, then revalidate over the network. Without
  // this, every visit shows loading spinners for a full round trip before any content appears.
  const [cachedSnapshot] = useState(readSnapshot);
  const [portfolioData, setPortfolioData] = useState(cachedSnapshot || EMPTY_PORTFOLIO_DATA);
  const [loading, setLoading] = useState(!cachedSnapshot);
  const [error, setError] = useState(null);
  const latestRequestRef = useRef(0);

  // Broadcast updates across tabs/windows.
  const broadcastUpdate = useCallback((data) => {
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        const ch = new BroadcastChannel('portfolio_updates');
        ch.postMessage({ type: 'update', data });
        ch.close();
      }
      // also write to localStorage to trigger storage events
      localStorage.setItem('portfolio_update', JSON.stringify({ data, ts: Date.now() }));
    } catch (e) {
      console.warn('Broadcast failed', e);
    }
  }, []);

  // Update local context and broadcast the change
  const updateLocalPortfolio = useCallback((partial) => {
    latestRequestRef.current += 1;
    setPortfolioData((prev) => {
      const next = deepMerge(prev, partial);
      writeSnapshot(next);
      broadcastUpdate(next);
      return next;
    });
  }, [broadcastUpdate]);

  useEffect(() => {
    const fetchPortfolioData = async () => {
      const requestId = ++latestRequestRef.current;
      try {
        const data = await portfolioAPI.getPortfolio();
        if (latestRequestRef.current !== requestId) return;
        const transformedData = transformPortfolioData(data);
        setPortfolioData(transformedData);
        writeSnapshot(transformedData);
        setError(null);
      } catch (err) {
        if (latestRequestRef.current !== requestId) return;
        console.error('Error fetching portfolio data:', err);
        setError(err.message);
        // Keep showing the snapshot if we have one — stale content beats an empty page.
        if (!cachedSnapshot) setPortfolioData(EMPTY_PORTFOLIO_DATA);
      } finally {
        if (latestRequestRef.current === requestId) setLoading(false);
      }
    };

    fetchPortfolioData();
    // Listen for cross-tab updates via BroadcastChannel or storage
    let ch;
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel('portfolio_updates');
      ch.onmessage = (ev) => {
        if (ev.data?.type === 'update' && ev.data.data) {
          latestRequestRef.current += 1;
          setPortfolioData(ev.data.data);
          writeSnapshot(ev.data.data);
        }
      };
    }

    const onStorage = (e) => {
      if (e.key === 'portfolio_update' || e.key === 'portfolio_snapshot') {
        try {
          const payload = JSON.parse(e.newValue);
          const maybeData = payload?.data || payload || null;
          if (maybeData) {
            latestRequestRef.current += 1;
            setPortfolioData(maybeData);
            writeSnapshot(maybeData);
          }
        } catch (err) {
          // ignore
        }
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      latestRequestRef.current += 1;
      if (ch) ch.close();
      window.removeEventListener('storage', onStorage);
    };
    // cachedSnapshot comes from useState, so its identity is stable and this runs once.
  }, [cachedSnapshot]);

  // Called by the admin panel after saving, so it must read through every cache layer.
  const refreshPortfolio = useCallback(async () => {
    const requestId = ++latestRequestRef.current;
    try {
      const data = await portfolioAPI.getPortfolio({ fresh: true });
      if (latestRequestRef.current !== requestId) return null;
      const transformedData = transformPortfolioData(data);
      setPortfolioData(transformedData);
      writeSnapshot(transformedData);
      setError(null);
      setLoading(false);
      return transformedData;
    } catch (err) {
      if (latestRequestRef.current !== requestId) return null;
      console.error('Error refreshing portfolio:', err);
      throw err;
    }
  }, []);

  // A fresh object literal here would give every consumer a new context value on every provider
  // render, re-rendering the whole page for an unrelated state change.
  const value = useMemo(
    () => ({ portfolioData, loading, error, refreshPortfolio, updateLocalPortfolio }),
    [portfolioData, loading, error, refreshPortfolio, updateLocalPortfolio]
  );

  return (
    <PortfolioContext.Provider value={value}>
      {children}
    </PortfolioContext.Provider>
  );
};

