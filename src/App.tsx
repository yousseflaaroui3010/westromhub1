import { useEffect, Suspense } from 'react';
import { Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { PublicHeader } from './components/PublicHeader';
import { PublicFooter } from './components/PublicFooter';
import { HomeView } from './components/HomeView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { NotFoundView } from './components/NotFoundView';

import { lazyPage } from './lib/lazyPage';
import { canonicalOf, pageFor } from './seo/pages';

const TaxView = lazyPage(() => import('./components/TaxView').then(m => ({ default: m.TaxView })));
const InsuranceView = lazyPage(() => import('./components/InsuranceView').then(m => ({ default: m.InsuranceView })));
const PrivacyView = lazyPage(() => import('./components/PrivacyView').then(m => ({ default: m.PrivacyView })));
// Owner portfolio page: a MOCKUP with invented data, its own look, outside the hub's header and footer.
const PortfolioPreview = lazyPage(() => import('./portfolio/PortfolioPreview'));
const RealPortfolio = lazyPage(() => import('./portfolio/RealPortfolio'));

export type ViewState = 'home' | 'taxes' | 'insurance';

export default function App() {
  const navigate = useNavigate();
  const location = useLocation();

  const currentView = location.pathname === '/taxes' ? 'taxes' :
                      location.pathname === '/insurance' ? 'insurance' : 'home';

  const onNavigate = (view: ViewState) => {
    if (view === 'home') navigate('/');
    else if (view === 'taxes') navigate('/taxes');
    else if (view === 'insurance') navigate('/insurance');
  };

  const isPortfolio = location.pathname.startsWith('/portfolio-preview') || /^\/portfolio(\/|$)/.test(location.pathname);

  useEffect(() => {
    if (isPortfolio) return; // that page sets its own title
    // The same titles, descriptions and canonicals the build writes into each
    // page's HTML (src/seo/pages.ts), kept in step as the visitor moves around.
    const page = pageFor(location.pathname);
    document.title = page.title;
    const set = (selector: string, attr: string, value: string) => document.querySelector(selector)?.setAttribute(attr, value);
    set('meta[name="description"]', 'content', page.description);
    set('meta[property="og:title"]', 'content', page.title);
    set('meta[property="og:description"]', 'content', page.description);
    if (!page.noindex) {
      set('link[rel="canonical"]', 'href', canonicalOf(page));
      set('meta[property="og:url"]', 'content', canonicalOf(page));
    }
  }, [location.pathname, isPortfolio]);

  if (isPortfolio) {
    return (
      <ErrorBoundary resetKey={location.pathname}>
        <Suspense fallback={<div style={{ minHeight: '100vh', background: '#05070c' }} aria-busy="true" />}>
          {location.pathname.startsWith('/portfolio-preview') ? <PortfolioPreview /> : <RealPortfolio />}
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to main content
      </a>

      <PublicHeader
        onNavigateHome={() => navigate('/')}
        currentView={currentView}
        onNavigate={onNavigate}
      />

      <main id="main-content" role="main" tabIndex={-1} className="flex-grow flex flex-col">
        <ErrorBoundary resetKey={location.pathname}>
          <Suspense fallback={
            <div className="flex-grow" aria-busy="true">
              <div className="h-56 bg-primary md:h-72" />
              <div className="container-page animate-pulse space-y-4 py-14">
                <div className="h-8 w-1/3 rounded bg-slate-200" />
                <div className="h-64 w-full rounded-2xl bg-slate-100" />
              </div>
            </div>
          }>
            <Routes>
              <Route path="/" element={<HomeView onNavigate={onNavigate} />} />
              <Route path="/taxes" element={<TaxView />} />
              <Route path="/insurance" element={<InsuranceView />} />
              <Route path="/privacy" element={<PrivacyView />} />
              <Route path="*" element={<NotFoundView />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>

      <PublicFooter />
    </div>
  );
}
