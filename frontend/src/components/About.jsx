import { m } from 'framer-motion';
import { useInView } from 'framer-motion';
import { useRef } from 'react';
import { HiCheckBadge } from 'react-icons/hi2';
import { Target, GraduationCap, MapPin, CircleCheck, Languages } from 'lucide-react';
import { Link } from 'react-scroll';
import { usePortfolioData } from '../context/usePortfolioData';
import { cloudinaryUrl, cloudinarySrcSet, IMAGE_SIZES } from '../utils/cloudinary';

const FACT_ICONS = {
  Focus: Target,
  Education: GraduationCap,
  Location: MapPin,
  Availability: CircleCheck,
  Languages: Languages,
};

export default function About() {
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true, margin: '-100px' });
  const { portfolioData } = usePortfolioData();
  const { about } = portfolioData;
  // The About rectangle has its own image; without one it reuses the Hero (circle) photo.
  const imageUrl = (raw) => (typeof raw === 'object' ? raw?.secure_url || raw?.url : raw) || null;
  const profileImageRaw = imageUrl(portfolioData.profile?.aboutImage)
    || imageUrl(portfolioData.profile?.profileImage)
    || '/profile.png';
  const profileImage = cloudinaryUrl(profileImageRaw, { width: IMAGE_SIZES.aboutPortrait, crop: 'fill', gravity: 'north' });
  const profileImageSrcSet = cloudinarySrcSet(profileImageRaw, {
    widths: [320, 360],
    crop: 'fill',
    gravity: 'north',
  });

  const facts = [
    { label: 'Focus', value: about.role },
    { label: 'Education', value: about.education },
    { label: 'Location', value: about.location },
    { label: 'Availability', value: portfolioData.profile?.availability },
    { label: 'Languages', value: about.languages },
  ].filter((fact) => fact.value);

  const introParagraphs = (about.introDescription || '')
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  return (
    <section id="about" className="section-space relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-b from-[#F1F5F9] via-[#F8FAFC] to-[#F1F5F9]" />
      <div className="blob w-[400px] h-[400px] bg-[#36454F] top-0 right-0 opacity-[0.05]" />

      <div className="container-custom relative z-10" ref={ref}>
        {/* Section Header */}
        <m.div
          className="mb-10 text-center sm:mb-14 lg:mb-16"
          initial={{ opacity: 0, y: 30 }}
          animate={isInView ? { opacity: 1, y: 0 } : {}}
          transition={{ duration: 0.6 }}
        >
          <h2 className="section-title">
            About <span className="text-gradient">Me</span>
          </h2>
          <p className="section-subtitle">
            The path from hands-on IT support to data-driven software.
          </p>
        </m.div>

        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-2 lg:gap-20">

          {/* Left Column: Text & Content */}
          <m.div
            initial={{ opacity: 0, x: -50 }}
            animate={isInView ? { opacity: 1, x: 0 } : {}}
            transition={{ duration: 0.7, delay: 0.3 }}
            className="flex flex-col items-start text-left"
          >
            <h3 className="text-[clamp(1.5rem,5vw,2rem)] font-bold font-display text-[#0F172A] mb-4 leading-tight">
              {about.introHeading}
              {about.introHeadingHighlight && <> <span className="text-gradient">{about.introHeadingHighlight}</span></>}
            </h3>

            <div className="max-w-xl mb-6">
              {introParagraphs.map((paragraph, i) => (
                <p key={i} className="text-[#64748B] leading-relaxed mb-3 last:mb-0">
                  {paragraph}
                </p>
              ))}
            </div>

            {/* Highlights */}
            <div className="space-y-3 mb-8">
              {about.highlights.map((item, i) => (
                <m.div
                  key={i}
                  className="flex items-start gap-3"
                  initial={{ opacity: 0, x: 20 }}
                  animate={isInView ? { opacity: 1, x: 0 } : {}}
                  transition={{ delay: 0.5 + i * 0.1 }}
                >
                  <HiCheckBadge className="w-5 h-5 text-[#36454F] flex-shrink-0 mt-0.5" />
                  <span className="text-[#0F172A] text-sm">{item}</span>
                </m.div>
              ))}
            </div>

            {/* Quick Facts Grid */}
            <div className="grid w-full grid-cols-1 gap-3 min-[430px]:grid-cols-2 sm:gap-4 mb-8">
              {facts.map(({ label, value }) => {
                const Icon = FACT_ICONS[label];
                return (
                  <div key={label} className="glass-card min-w-0 p-4 rounded-xl flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#36454F]/10 text-[#36454F]">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <span className="text-[10px] text-[#64748B] uppercase tracking-wider block">{label}</span>
                      <span className="block break-words text-sm text-[#0F172A] font-medium">{value}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:flex-wrap sm:gap-4 [&>*]:w-full sm:[&>*]:w-auto [&_button]:w-full sm:[&_button]:w-auto">
              <Link to="contact" smooth={true} duration={600} offset={-80}>
                <button id="about-hire-btn" className="btn-primary">Let's Work Together</button>
              </Link>
              <Link to="projects" smooth={true} duration={600} offset={-80}>
                <button id="about-projects-btn" className="btn-outline">View Projects</button>
              </Link>
            </div>
          </m.div>

          {/* Right Column: Image Side */}
          <m.div
            className="relative flex justify-center lg:justify-end"
            initial={{ opacity: 0, x: 50 }}
            animate={isInView ? { opacity: 1, x: 0 } : {}}
            transition={{ duration: 0.7, delay: 0.2 }}
          >
            <div className="relative w-full max-w-[360px] px-3 sm:px-0">

              {/* Main Image Container */}
              <div
                className="relative w-full rounded-3xl p-[2px] overflow-hidden group shadow-[0_8px_30px_rgba(15,23,42,0.08)]"
                style={{ background: 'linear-gradient(135deg, #36454F 0%, #36454F 58%, #C9A227 100%)' }}
              >
                <div className="relative rounded-[calc(1.5rem-2px)] overflow-hidden bg-[#F8FAFC] h-full w-full">
                  <img
                    src={profileImage}
                    srcSet={profileImageSrcSet}
                    sizes="(max-width: 639px) calc(100vw - 24px), 360px"
                    alt={portfolioData.name ? `${portfolioData.name} about profile` : 'Portfolio profile'}
                    className="w-full h-auto object-cover object-top transition duration-500 group-hover:scale-[1.02]"
                    style={{ minHeight: 'min(400px, 110vw)', objectPosition: 'top center' }}
                    width={360}
                    height={400}
                    loading="lazy"
                    decoding="async"
                    onError={(event) => { event.currentTarget.src = '/profile.png'; }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#FFFFFF]/80 via-[#FFFFFF]/20 to-transparent pointer-events-none" />
                </div>
              </div>

              {/* Floating card - Experience */}
              <m.div
                className="absolute -bottom-4 right-0 hidden glass-card px-5 py-4 rounded-2xl shadow-[0_0_30px_rgba(0,0,0,0.1)] z-20 border border-[#E2E8F0]/30 sm:block sm:-right-6"
                initial={{ opacity: 0, y: 20 }}
                animate={isInView ? { opacity: 1, y: 0 } : {}}
                transition={{ delay: 0.6 }}
              >
                <span className="text-2xl font-bold font-display text-gradient block">{about.yearsOfExperience}+</span>
                <span className="text-xs text-[#64748B]">Year of Experience</span>
              </m.div>

              {/* Floating card - Projects */}
              <m.div
                className="absolute -top-6 -left-6 hidden glass-card px-5 py-4 rounded-2xl shadow-[0_0_30px_rgba(0,0,0,0.1)] z-20 border border-[#E2E8F0]/30 sm:block"
                initial={{ opacity: 0, y: -20 }}
                animate={isInView ? { opacity: 1, y: 0 } : {}}
                transition={{ delay: 0.7 }}
              >
                <span className="text-2xl font-bold font-display text-gradient block">{portfolioData.projects.length}</span>
                <span className="text-xs text-[#64748B]">Projects Done</span>
              </m.div>

            </div>
          </m.div>

        </div>
      </div>
    </section>
  );
}
