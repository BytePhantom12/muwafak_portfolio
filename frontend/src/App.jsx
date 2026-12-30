import { lazy, Suspense } from 'react';
import { LazyMotion, domAnimation, MotionConfig } from 'framer-motion';
import { BrowserRouter as Router, Routes, Route, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import About from './components/About';
import Skills from './components/Skills';
import Journey from './components/Journey';
import Projects from './components/Projects';
import Research from './components/Research';
import Certifications from './components/Certifications';
import Contact from './components/Contact';
import Footer from './components/Footer';
import NotFound from './components/NotFound';
import { Analytics } from '@vercel/analytics/react';
import { PortfolioProvider } from './context/PortfolioContext';

const AdminApp = lazy(() => import('./admin/AdminApp'));

const RouteFallback = () => (
  <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]" role="status">
    <span className="h-12 w-12 animate-spin rounded-full border-4 border-[#36454F] border-t-transparent" />
    <span className="sr-only">Loading page</span>
  </div>
);

const SectionDivider = () => (
  <div className="w-full h-px bg-gradient-to-r from-transparent via-[#36454F]/20 to-transparent" />
);

function Portfolio() {
  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <Navbar />
      <main>
        <Hero />
        <SectionDivider />
        <Projects />
        <SectionDivider />
        <Research />
        <SectionDivider />
        <About />
        <SectionDivider />
        <Skills />
        <SectionDivider />
        <Journey />
        <SectionDivider />
        <Certifications />
        <SectionDivider />
        <Contact />
      </main>
      <Footer />
    </div>
  );
}

function AppContent() {
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');

  return (
    <>
      <Routes>
        <Route path="/" element={<Portfolio />} />
        <Route path="/admin/*" element={<Suspense fallback={<RouteFallback />}><AdminApp /></Suspense>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      {!isAdminRoute && <Analytics />}
    </>
  );
}

export default function App() {
  return (
    // Components use the featureless `m` component; LazyMotion supplies only the DOM animation and
    // gesture features they actually need, instead of framer-motion's full runtime. No layout or
    // drag animations are used anywhere, so domAnimation is sufficient — `strict` makes any stray
    // `motion.*` usage fail loudly rather than silently pulling the full bundle back in.
    <LazyMotion features={domAnimation} strict>
      {/* The CSS prefers-reduced-motion block in index.css cannot reach these: framer-motion
          animates via inline styles from JS, so it needs to be told separately. reducedMotion
          "user" drops transform and layout animations for those users while keeping opacity. */}
      <MotionConfig reducedMotion="user">
        <PortfolioProvider>
          <Router>
            <AppContent />
          </Router>
        </PortfolioProvider>
      </MotionConfig>
    </LazyMotion>
  );
}
