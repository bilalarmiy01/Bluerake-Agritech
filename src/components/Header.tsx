import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { LogOut, Menu, Sprout, X } from 'lucide-react';
import { homePathFor, useAuth, type UserRole } from '../auth/AuthContext';

export const PORTAL_LABEL: Record<UserRole, string> = {
  farmer: 'My Farm',
  supplier: 'Supplier Portal',
  admin: 'Team Console',
  extension_officer: 'Field Console',
};

const PORTAL_PREFIXES = ['/farmer', '/supplier', '/admin', '/officer'];

const navigationItems = [
  { path: '/', label: 'Home' },
  { path: '/about', label: 'About' },
  { path: '/services', label: 'Services' },
  { path: '/contact', label: 'Contact' },
];

const Header = () => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const auth = useAuth();

  const onPortal = PORTAL_PREFIXES.some((p) => location.pathname.startsWith(p));
  const signedIn = Boolean(auth.session && auth.role);

  const handleSignOut = async () => {
    await auth.signOut();
    navigate('/login', { replace: true });
  };

  // Inside a portal: only what that person needs. No links to anyone else's area.
  if (onPortal && signedIn && auth.role) {
    return (
      <nav className="bg-white shadow">
        <div className="container mx-auto px-4">
          <div className="flex justify-between items-center h-16">
            <Link to="/" className="flex items-center" title="BlueRake home">
              <Sprout className="h-8 w-8 text-green-600" />
              <span className="ml-2 text-xl font-bold text-green-800">BlueRake</span>
              <span className="ml-3 pl-3 border-l border-gray-300 text-gray-600">{PORTAL_LABEL[auth.role]}</span>
            </Link>
            <div className="flex items-center gap-4">
              <span className="hidden sm:block text-sm text-gray-500">{auth.session?.user.email}</span>
              <button
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-gray-700 hover:text-green-700"
              >
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            </div>
          </div>
        </div>
      </nav>
    );
  }

  const accountLinks = signedIn && auth.role ? (
    <>
      <Link to={homePathFor(auth.role)} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg transition-colors text-center">
        Go to {PORTAL_LABEL[auth.role]}
      </Link>
      <button onClick={handleSignOut} className="text-gray-600 hover:text-green-700 font-medium">
        Sign out
      </button>
    </>
  ) : (
    <>
      <Link to="/login" className="text-green-600 hover:text-green-700 font-medium">
        Sign in
      </Link>
      <Link to="/register" className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg transition-colors text-center">
        Get started
      </Link>
    </>
  );

  return (
    <header className="bg-white shadow-lg sticky top-0 z-50">
      <nav className="container mx-auto px-4">
        <div className="flex justify-between items-center h-16">
          <Link to="/" className="flex items-center">
            <Sprout className="h-8 w-8 text-green-600" />
            <span className="ml-2 text-xl font-bold text-green-800">BlueRake AgriTech Ghana</span>
          </Link>

          <div className="hidden md:flex items-center space-x-8">
            {navigationItems.map((item) => (
              <Link
                key={item.path}
                to={item.path}
                className={`text-gray-700 hover:text-green-600 transition-colors ${
                  location.pathname === item.path ? 'text-green-600 font-medium' : ''
                }`}
              >
                {item.label}
              </Link>
            ))}
            <div className="flex items-center space-x-4">{accountLinks}</div>
          </div>

          <button
            className="md:hidden"
            aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setIsMenuOpen(!isMenuOpen)}
          >
            {isMenuOpen ? <X className="h-6 w-6 text-gray-700" /> : <Menu className="h-6 w-6 text-gray-700" />}
          </button>
        </div>

        {isMenuOpen && (
          <div className="md:hidden py-4 border-t border-gray-200">
            <div className="flex flex-col space-y-4" onClick={() => setIsMenuOpen(false)}>
              {navigationItems.map((item) => (
                <Link
                  key={item.path}
                  to={item.path}
                  className={`text-gray-700 hover:text-green-600 transition-colors ${
                    location.pathname === item.path ? 'text-green-600 font-medium' : ''
                  }`}
                >
                  {item.label}
                </Link>
              ))}
              <div className="flex flex-col space-y-2 pt-4 border-t border-gray-200">{accountLinks}</div>
            </div>
          </div>
        )}
      </nav>
    </header>
  );
};

export default Header;
