import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Lock, Mail } from 'lucide-react';
import toast from 'react-hot-toast';
import { homePathFor, useAuth } from '../../auth/AuthContext';

interface LoginFormData {
  email: string;
  password: string;
}

const LoginForm = () => {
  const { register, handleSubmit, getValues, trigger, formState: { errors, isSubmitting } } =
    useForm<LoginFormData>();
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [resetSent, setResetSent] = useState(false);
  const [signInProblem, setSignInProblem] = useState<string | null>(null);

  // Already signed in: go straight to your own page.
  if (!auth.loading && auth.session && auth.role) {
    return <Navigate to={homePathFor(auth.role)} replace />;
  }

  const onSubmit = async (data: LoginFormData) => {
    try {
      const { role, problem } = await auth.signIn(data.email, data.password);
      if (!role) {
        // Signed in, but nothing to show them. Say why instead of dropping them on the home page.
        setSignInProblem(problem);
        return;
      }
      const from = (location.state as { from?: string } | null)?.from;
      const target = from && from.startsWith(homePathFor(role)) ? from : homePathFor(role);
      navigate(target, { replace: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'We could not sign you in. Please try again.');
    }
  };

  const onForgotPassword = async () => {
    if (!(await trigger('email'))) return;
    try {
      await auth.sendPasswordReset(getValues('email'));
      setResetSent(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'We could not send the reset email.');
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="max-w-md w-full space-y-8 bg-white p-8 rounded-xl shadow-lg">
        <div className="text-center">
          <h2 className="text-3xl font-bold text-gray-900">Welcome back</h2>
          <p className="mt-2 text-sm text-gray-600">Sign in to your BlueRake account</p>
        </div>

        <form className="mt-8 space-y-6" onSubmit={handleSubmit(onSubmit)}>
          {(signInProblem || (auth.session && !auth.loading && !auth.role && auth.roleProblem)) && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
              <p className="font-semibold">You are signed in, but we cannot open your page yet.</p>
              <p className="mt-1">{signInProblem ?? auth.roleProblem}</p>
              <button type="button" onClick={() => void auth.signOut()} className="mt-2 underline font-medium">
                Sign out
              </button>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-gray-700">
                Email address
              </label>
              <div className="mt-1 relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Mail className="h-5 w-5 text-gray-400" />
                </div>
                <input
                  id="email"
                  {...register('email', {
                    required: 'Enter your email address',
                    pattern: { value: /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i, message: 'Enter a valid email address' },
                  })}
                  type="email"
                  autoComplete="email"
                  className="appearance-none block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-green-500 focus:border-green-500"
                  placeholder="you@example.com"
                />
              </div>
              {errors.email && <p className="mt-1 text-sm text-red-600">{errors.email.message}</p>}
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-gray-700">
                Password
              </label>
              <div className="mt-1 relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Lock className="h-5 w-5 text-gray-400" />
                </div>
                <input
                  id="password"
                  {...register('password', { required: 'Enter your password' })}
                  type="password"
                  autoComplete="current-password"
                  className="appearance-none block w-full pl-10 pr-3 py-2 border border-gray-300 rounded-md shadow-sm placeholder-gray-400 focus:outline-none focus:ring-green-500 focus:border-green-500"
                  placeholder="••••••••"
                />
              </div>
              {errors.password && <p className="mt-1 text-sm text-red-600">{errors.password.message}</p>}
            </div>
          </div>

          <div className="text-sm text-right">
            <button
              type="button"
              onClick={onForgotPassword}
              className="font-medium text-green-600 hover:text-green-500"
            >
              Forgot your password?
            </button>
            {resetSent && (
              <p className="mt-1 text-gray-600 text-left" role="status">
                If that email has an account, we have sent a link to reset your password.
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full flex justify-center py-2 px-4 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-green-500 disabled:opacity-60"
          >
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>

          <p className="text-center text-sm text-gray-600">
            New to BlueRake?{' '}
            <Link to="/register" className="font-medium text-green-600 hover:text-green-500">
              Create an account
            </Link>
          </p>
          <p className="text-center text-xs text-gray-500">
            Extension officer?{' '}
            <Link to="/register?as=officer" className="font-medium text-green-600 hover:text-green-500">
              Register here
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
};

export default LoginForm;
