import React, { useEffect } from 'react';
import { revealOnScroll } from './lib/motion';
import { BrowserRouter as Router, Navigate, Routes, Route, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './auth/AuthContext';
import RequireRole from './auth/RequireRole';
import Header from './components/Header';
import Footer from './components/Footer';
import HomePage from './components/HomePage';
import CorporateLandingPage from './components/CorporateLandingPage';
import AboutPage from './components/AboutPage';
import ServicesPage from './components/ServicesPage';
import ContactPage from './components/ContactPage';
import CentralizedSystem from './components/CentralizedSystem';
import FarmerPortal from './components/FarmerPortal';
import SupplierPortal from './components/SupplierPortal';
import OfficerPortal from './components/officer/OfficerPortal';
import AccessibilityControls from './components/AccessibilityControls';
import PageBackground from './components/PageBackground';
import LoginForm from './components/auth/LoginForm';
import RegisterForm from './components/auth/RegisterForm';

const PORTAL_PREFIXES = ['/farmer', '/supplier', '/admin', '/officer'];

const WebsiteLayout = ({ children }: { children: React.ReactNode }) => {
  const location = useLocation();
  const isAuthRoute = ['/login', '/register'].includes(location.pathname);
  const isCorporateRoute = location.pathname === '/';
  const isPortalRoute = PORTAL_PREFIXES.some((p) => location.pathname.startsWith(p));

  // Each screen's sections ease in as they scroll into view.
  useEffect(() => {
    let cleanup = () => {};
    const frame = requestAnimationFrame(() => {
      cleanup = revealOnScroll();
    });
    return () => {
      cancelAnimationFrame(frame);
      cleanup();
    };
  }, [location.pathname]);

  return (
    <div className="min-h-screen">
      <PageBackground />
      {!isAuthRoute && !isCorporateRoute && <Header />}
      <main key={location.pathname} className="page-enter">{children}</main>
      {!isAuthRoute && !isPortalRoute && !isCorporateRoute && <Footer />}
      <AccessibilityControls />
      <Toaster position="top-right" />
    </div>
  );
};

function App() {
  return (
    <Router>
      <AuthProvider>
        <WebsiteLayout>
          <Routes>
            <Route path="/" element={<CorporateLandingPage />} />
            <Route path="/BlueRakeAgriTech" element={<HomePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/login" element={<LoginForm />} />
            <Route path="/register" element={<RegisterForm />} />

            {/* One portal per role. Each is only reachable by that role. */}
            <Route path="/farmer" element={<RequireRole role="farmer"><FarmerPortal /></RequireRole>} />
            <Route path="/supplier" element={<RequireRole role="supplier"><SupplierPortal /></RequireRole>} />
            <Route path="/admin" element={<RequireRole role="admin"><CentralizedSystem /></RequireRole>} />
            <Route path="/officer" element={<RequireRole role="extension_officer"><OfficerPortal /></RequireRole>} />

            {/* Old addresses */}
            <Route path="/system" element={<Navigate to="/admin" replace />} />
            <Route path="/bank" element={<Navigate to="/supplier" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </WebsiteLayout>
      </AuthProvider>
    </Router>
  );
}

export default App;
