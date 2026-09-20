import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import { usePortfolioData } from '../context/usePortfolioData';
import SkillIcon from './SkillIcon';

function CategoryCard({ category, index }) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 30 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-40px' }}
      transition={{ duration: 0.5, delay: index * 0.08 }}
      whileHover={{ y: -6 }}
      className="group relative flex h-full flex-col overflow-hidden rounded-[1.25rem] border border-[#E2E8F0] bg-white transition-all hover:border-[#E3D3A0] hover:shadow-card"
    >
      <div
        className="absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-[0.03]"
        style={{ background: category.color }}
      />

      {/* Card header: category name + how many skills sit under it */}
      <header className="relative flex items-center justify-between gap-3 px-5 py-4 sm:px-6 sm:py-5">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: category.color, boxShadow: `0 0 10px ${category.color}` }}
          />
          <h3 className="min-w-0 break-words text-lg font-bold tracking-wide text-[#0F172A] sm:text-xl">
            {category.name}
          </h3>
        </div>
        <span
          className="flex h-7 min-w-[1.75rem] shrink-0 items-center justify-center rounded-full px-2 text-sm font-bold"
          style={{ backgroundColor: `${category.color}1A`, color: category.color }}
        >
          {category.skills.length}
        </span>
      </header>

      <div className="relative h-px bg-[#E2E8F0]" />

      <ul className="relative flex flex-col px-2 py-2 sm:px-3 sm:py-3">
        {category.skills.map((skill) => (
          <li
            key={skill.name}
            className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-[#F8FAFC]"
          >
            <span className="flex min-w-0 items-center gap-3">
              <SkillIcon
                skill={skill}
                className="h-5 w-5 shrink-0"
                imageClassName="h-5 w-5 object-contain"
                style={{ color: skill.color }}
              />
              <span className="min-w-0 break-words text-sm font-medium text-[#0F172A]">
                {skill.name}
              </span>
            </span>
            <Check className="h-4 w-4 shrink-0 text-[#36454F]" aria-hidden="true" />
          </li>
        ))}
      </ul>
    </motion.article>
  );
}

export default function Skills() {
  const { portfolioData, loading } = usePortfolioData();
  const categories = portfolioData.skillCategories;

  if (loading) {
    return (
      <section id="skills" className="py-24 md:py-32 relative overflow-hidden bg-[#F1F5F9]">
        <div className="container-custom flex items-center justify-center">
          <div className="text-center">
            <div className="w-16 h-16 border-4 border-[#36454F] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
            <p className="text-[#64748B]">Loading skills...</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section id="skills" className="section-space relative overflow-hidden bg-[#F1F5F9]">
      {/* Subtle Background Elements */}
      <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-[#E2E8F0]/20 to-transparent" />
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-[#E3D3A0]/10 via-[#F1F5F9] to-[#F1F5F9] pointer-events-none" />

      <div className="container-custom relative z-10">

        {/* Header Section */}
        <motion.div
          className="mb-10 max-w-2xl text-left sm:mb-14 lg:mb-16"
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-100px' }}
          transition={{ duration: 0.6 }}
        >
          <h2 className="section-title mb-5">
            Technical <span className="text-[#36454F]">Skills</span>
          </h2>
          <p className="section-subtitle mx-0">
            Technologies I use to build, analyze and deploy solutions.
          </p>
        </motion.div>

        {/* Category Cards */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 md:gap-6">
          {categories.map((category, index) => (
            <CategoryCard key={category.name} category={category} index={index} />
          ))}
        </div>

      </div>
    </section>
  );
}
