import React, { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Building2, Lock, Mail, Phone, Sprout, Store, User } from 'lucide-react';
import toast from 'react-hot-toast';
import { homePathFor, useAuth } from '../../auth/AuthContext';

// Extension officers are not offered in the picker: they arrive through /register?as=officer.
type Choice = 'farmer' | 'supplier' | 'extension_officer';

interface RegisterFormData {
  fullName: string;
  organisation: string;
  email: string;
  phone: string;
  password: string;
  confirmPassword: string;
}

const CHOICES: { id: Choice; title: string; blurb: string; icon: React.ReactNode }[] = [
  {
    id: 'farmer',
    title: 'I am a farmer',
    blurb: 'See how ready your farm is and get offers of seed, fertilizer and tools from suppliers.',
    icon: <Sprout className="h-6 w-6" />,
  },
  {
    id: 'supplier',
    title: 'I supply farm inputs',
    blurb: 'Find farmers you can trust to supply on credit.',
    icon: <Store className="h-6 w-6" />,
  },
];

const RegisterForm = () => {
  const [params] = useSearchParams();
  const as = params.get('as');
  const initial: Choice = as === 'supplier' ? 'supplier' : as === 'officer' ? 'extension_officer' : 'farmer';
  const [choice, setChoice] = useState<Choice>(initial);
  const officerMode = choice === 'extension_officer';
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<RegisterFormData>();
  const auth = useAuth();
  const navigate = useNavigate();

  if (!auth.loading && auth.session && auth.role) {
    return <Navigate to={homePathFor(auth.role)} replace />;
  }

  const onSubmit = async (data: RegisterFormData) => {
    try {
      const signedIn = await auth.signUp({
        email: data.email,
        password: data.password,
        role: choice,
        fullName: data.fullName,
        phone: data.phone,
        organisation: choice === 'farmer' ? undefined : data.organisation,
      });
      if (signedIn) {
        navigate(choice === 'farmer' ? '/farmer' : choice === 'supplier' ? '/supplier' : '/officer', { replace: true });
      } else {
        setConfirmEmail(data.email);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'We could not create your account. Please try again.');
    }
  };

  if (confirmEmail) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-white p-8 rounded-xl shadow-lg text-center">
          <h2 className="text-2xl font-bold text-gray-900">Check your email</h2>
          <p className="mt-3 text-gray-600">
            We sent a confirmation link to <strong>{confirmEmail}</strong>. Open it, then sign in to continue.
          </p>
          <Link
            to="/login"
            className="mt-6 inline-block px-5 py-2 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700"
          >
            Go to sign in
          </Link>
        </div>
      </div>
    );
  }

  const field =
    'appearance-none block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-green-500 focus:border-green-500';

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <div className="max-w-lg w-full space-y-6 bg-white p-8 rounded-xl shadow-lg">
        <div className="text-center">
          <h2 className="text-3xl font-bold text-gray-900">
            {officerMode ? 'Extension officer sign-up' : 'Create your account'}
          </h2>
          <p className="mt-2 text-sm text-gray-600">
            {officerMode ? (
              <>
                Not an extension officer?{' '}
                <button type="button" onClick={() => setChoice('farmer')} className="font-medium text-green-600 hover:text-green-500">
                  Choose another account type
                </button>
              </>
            ) : (
              'Choose what describes you best.'
            )}
          </p>
        </div>

        <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 ${officerMode ? 'hidden' : ''}`} role="radiogroup" aria-label="Account type">
          {CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={choice === c.id}
              onClick={() => setChoice(c.id)}
              className={`text-left p-4 rounded-xl border-2 transition-colors ${
                choice === c.id ? 'border-green-600 bg-green-50' : 'border-gray-200 hover:border-green-300'
              }`}
            >
              <span className="text-green-700">{c.icon}</span>
              <span className="block mt-2 font-semibold text-gray-900">{c.title}</span>
              <span className="block mt-1 text-xs text-gray-600">{c.blurb}</span>
            </button>
          ))}
        </div>

        <form className="space-y-4" onSubmit={handleSubmit(onSubmit)}>
          {choice !== 'farmer' && (
            <div>
              <label htmlFor="organisation" className="block text-sm font-medium text-gray-700">
                {officerMode ? 'District office or employer' : 'Business name'}
              </label>
              <div className="mt-1 relative">
                <Building2 className="absolute left-3 top-2.5 h-5 w-5 text-gray-400" />
                <input
                  id="organisation"
                  {...register('organisation', {
                    required: officerMode ? 'Enter where you work' : 'Enter your business name',
                  })}
                  className={field}
                  placeholder={officerMode ? 'e.g. Ejura District Agriculture Office' : 'Farmers will see this name'}
                />
              </div>
              {errors.organisation && <p className="mt-1 text-sm text-red-600">{errors.organisation.message}</p>}
            </div>
          )}

          <div>
            <label htmlFor="fullName" className="block text-sm font-medium text-gray-700">
              {choice === 'supplier' ? 'Your name' : 'Full name'}
            </label>
            <div className="mt-1 relative">
              <User className="absolute left-3 top-2.5 h-5 w-5 text-gray-400" />
              <input
                id="fullName"
                {...register('fullName', { required: 'Enter your name' })}
                className={field}
                placeholder="e.g. Kofi Mensah"
              />
            </div>
            {errors.fullName && <p className="mt-1 text-sm text-red-600">{errors.fullName.message}</p>}
          </div>

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700">
              Email address
            </label>
            <div className="mt-1 relative">
              <Mail className="absolute left-3 top-2.5 h-5 w-5 text-gray-400" />
              <input
                id="email"
                type="email"
                autoComplete="email"
                {...register('email', {
                  required: 'Enter your email address',
                  pattern: { value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i, message: 'Enter a valid email address' },
                })}
                className={field}
                placeholder="you@example.com"
              />
            </div>
            {errors.email && <p className="mt-1 text-sm text-red-600">{errors.email.message}</p>}
          </div>

          <div>
            <label htmlFor="phone" className="block text-sm font-medium text-gray-700">
              Phone number
            </label>
            <div className="mt-1 relative">
              <Phone className="absolute left-3 top-2.5 h-5 w-5 text-gray-400" />
              <input
                id="phone"
                type="tel"
                {...register('phone', {
                  required: 'Enter your phone number',
                  pattern: { value: /^[+\d][\d\s-]{8,}$/, message: 'Enter a valid phone number' },
                })}
                className={field}
                placeholder="+233 XX XXX XXXX"
              />
            </div>
            {errors.phone && <p className="mt-1 text-sm text-red-600">{errors.phone.message}</p>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                Password
              </label>
              <div className="mt-1 relative">
                <Lock className="absolute left-3 top-2.5 h-5 w-5 text-gray-400" />
                <input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  {...register('password', {
                    required: 'Choose a password',
                    minLength: { value: 8, message: 'Use at least 8 characters' },
                  })}
                  className={field}
                />
              </div>
              {errors.password && <p className="mt-1 text-sm text-red-600">{errors.password.message}</p>}
            </div>
            <div>
              <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700">
                Repeat password
              </label>
              <div className="mt-1 relative">
                <Lock className="absolute left-3 top-2.5 h-5 w-5 text-gray-400" />
                <input
                  id="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  {...register('confirmPassword', {
                    required: 'Repeat your password',
                    validate: (v) => v === watch('password') || 'The passwords do not match',
                  })}
                  className={field}
                />
              </div>
              {errors.confirmPassword && <p className="mt-1 text-sm text-red-600">{errors.confirmPassword.message}</p>}
            </div>
          </div>

          {choice === 'supplier' && (
            <p className="text-xs text-gray-600 bg-amber-50 border border-amber-200 rounded-md p-3">
              We check every supplier before they can see farmers. You can sign in straight away, and we will let you in
              once your business is approved.
            </p>
          )}

          {officerMode && (
            <p className="text-xs text-gray-600 bg-amber-50 border border-amber-200 rounded-md p-3">
              We check every extension officer before they can see farmers. You can sign in straight away, and we will let
              you in once your details are approved.
            </p>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full flex justify-center py-2.5 px-4 rounded-md shadow-sm text-sm font-medium text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 disabled:opacity-60"
          >
            {isSubmitting ? 'Creating your account…' : 'Create account'}
          </button>

          <p className="text-center text-sm text-gray-600">
            Already have an account?{' '}
            <Link to="/login" className="font-medium text-green-600 hover:text-green-500">
              Sign in
            </Link>
          </p>
          {!officerMode && (
            <p className="text-center text-xs text-gray-500">
              Extension officer?{' '}
              <Link to="/register?as=officer" onClick={() => setChoice('extension_officer')} className="font-medium text-green-600 hover:text-green-500">
                Register here
              </Link>
            </p>
          )}
        </form>
      </div>
    </div>
  );
};

export default RegisterForm;
