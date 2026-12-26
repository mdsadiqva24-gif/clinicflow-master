import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Info, Mail, Smartphone } from 'lucide-react';
import { Button, Card, Input } from '../../components/ui';
import {
  AuthRegistrationRequiredError,
  formatFirebaseAuthError,
  useAuth,
} from '../../context/AuthContext';
import { api, ApiError } from '../../lib/api';
import type { AuthUser } from '../../types';
import { cn } from '../../utils/cn';
import { getDefaultRouteForRole } from '../../utils/status';
import {
  extractFieldErrors,
  loginSchema,
  otpCodeSchema,
  phoneOtpSchema,
  toE164Phone,
} from '../../utils/validation';
import type { LoginFormValues } from '../../utils/validation';

type LoginTab = 'email' | 'phone';

const RECAPTCHA_CONTAINER_ID = 'clinicflow-phone-recaptcha';

function resolveRedirectTarget(
  user: AuthUser,
  redirectFrom: string | undefined
): string {
  const defaultRoute = getDefaultRouteForRole(user.role);
  if (!redirectFrom || !redirectFrom.startsWith('/') || redirectFrom.startsWith('//')) {
    return defaultRoute;
  }
  if (
    user.role === 'patient' &&
    (redirectFrom.startsWith('/patient') || redirectFrom.startsWith('/book'))
  ) {
    return redirectFrom;
  }
  if (
    (user.role === 'owner' || user.role === 'doctor') &&
    redirectFrom.startsWith('/admin')
  ) {
    return redirectFrom;
  }
  if (
    (user.role === 'nurse' || user.role === 'helper') &&
    redirectFrom.startsWith('/staff')
  ) {
    return redirectFrom;
  }
  return defaultRoute;
}

function GoogleMark() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function LoginPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    signInWithEmail,
    signInWithGoogle,
    sendPhoneOtp,
    confirmPhoneOtp,
    resetPhoneOtp,
    firebaseConfigured,
    authError,
  } = useAuth();
  const redirectFrom = (location.state as { from?: string } | null)?.from;

  const [activeTab, setActiveTab] = useState<LoginTab>('email');

  // Email / Password state
  const [values, setValues] = useState<LoginFormValues>({
    identifier: '',
    password: '',
  });
  const [errors, setErrors] = useState<
    Partial<Record<keyof LoginFormValues, string>>
  >({});

  // Phone OTP state
  const [phoneInput, setPhoneInput] = useState('');
  const [phoneError, setPhoneError] = useState<string | undefined>(undefined);
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [otpCodeError, setOtpCodeError] = useState<string | undefined>(undefined);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Shared UI feedback state
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    return () => {
      resetPhoneOtp();
    };
  }, [resetPhoneOtp]);

  const handleRegistrationRedirect = (err: AuthRegistrationRequiredError) => {
    navigate('/register', {
      replace: true,
      state: {
        providerAuthenticated: true,
        prefillName: err.prefillName,
        prefillEmail: err.prefillEmail,
        prefillPhone: err.prefillPhone,
        ...(redirectFrom ? { from: redirectFrom } : {}),
      },
    });
  };

  const handleEmailSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = loginSchema.safeParse(values);
    if (!parsed.success) {
      setErrors(extractFieldErrors(parsed.error));
      setNotice(null);
      setSubmitError(null);
      return;
    }

    setErrors({});
    setSubmitError(null);

    if (!firebaseConfigured) {
      setNotice(
        'Credentials passed validation. Configure VITE_FIREBASE_* environment variables to sign in against Firebase Authentication.'
      );
      return;
    }

    if (!parsed.data.identifier.includes('@')) {
      setPhoneInput(parsed.data.identifier);
      setActiveTab('phone');
      setNotice('Switch to Phone OTP below to verify your mobile number with a one-time code.');
      return;
    }

    setNotice(null);
    setLoading(true);
    try {
      const signedInUser = await signInWithEmail(
        parsed.data.identifier,
        parsed.data.password
      );
      navigate(resolveRedirectTarget(signedInUser, redirectFrom), {
        replace: true,
      });
    } catch (err) {
      setSubmitError(formatFirebaseAuthError(err, 'login'));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setSubmitError(null);
    setNotice(null);

    if (!firebaseConfigured) {
      setNotice(
        'Google Sign-In connects once VITE_FIREBASE_* environment variables are configured.'
      );
      return;
    }

    setGoogleLoading(true);
    try {
      const signedInUser = await signInWithGoogle();
      navigate(resolveRedirectTarget(signedInUser, redirectFrom), {
        replace: true,
      });
    } catch (err) {
      if (err instanceof AuthRegistrationRequiredError) {
        handleRegistrationRedirect(err);
        return;
      }
      setSubmitError(formatFirebaseAuthError(err, 'google'));
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSendOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = phoneOtpSchema.safeParse({ phone: phoneInput });
    if (!parsed.success) {
      setPhoneError(extractFieldErrors(parsed.error).phone);
      setSubmitError(null);
      setNotice(null);
      return;
    }

    setPhoneError(undefined);
    setSubmitError(null);
    setNotice(null);

    const normalizedE164 = toE164Phone(parsed.data.phone);

    if (!firebaseConfigured) {
      setNotice(
        'Mobile number validated. Phone OTP requires VITE_FIREBASE_* configuration and Firebase Phone Authentication enabled (Blaze plan may be required for SMS delivery).'
      );
      return;
    }

    setLoading(true);
    try {
      // Server-side abuse / rate-limit check before initiating SMS
      await api.checkPhoneOtpRateLimit(normalizedE164);
      await sendPhoneOtp(normalizedE164, RECAPTCHA_CONTAINER_ID);
      setOtpSentTo(normalizedE164);
      setOtpCode('');
      setOtpCodeError(undefined);
      setResendCooldown(60);
      setNotice(`Verification code sent to ${normalizedE164}.`);
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 429) {
        setSubmitError(err.message);
      } else {
        setSubmitError(formatFirebaseAuthError(err, 'phone'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = otpCodeSchema.safeParse({ code: otpCode });
    if (!parsed.success) {
      setOtpCodeError(extractFieldErrors(parsed.error).code);
      setSubmitError(null);
      return;
    }

    setOtpCodeError(undefined);
    setSubmitError(null);
    setLoading(true);
    try {
      const signedInUser = await confirmPhoneOtp(parsed.data.code);
      navigate(resolveRedirectTarget(signedInUser, redirectFrom), {
        replace: true,
      });
    } catch (err) {
      if (err instanceof AuthRegistrationRequiredError) {
        handleRegistrationRedirect(err);
        return;
      }
      setSubmitError(formatFirebaseAuthError(err, 'phone'));
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchTab = (tab: LoginTab) => {
    setActiveTab(tab);
    setSubmitError(null);
    setNotice(null);
    setErrors({});
    setPhoneError(undefined);
    setOtpCodeError(undefined);
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-[#FAFAF9]">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Sign in to ClinicFlow
          </h1>
          <p className="text-sm text-slate-600">
            Access your patient, staff, doctor, or clinic owner account.
          </p>
        </div>

        <Card padding="lg">
          {redirectFrom && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
            >
              Sign in to continue to <span className="font-medium">{redirectFrom}</span>.
            </div>
          )}

          {/* Method Tabs */}
          <div
            role="tablist"
            aria-label="Sign-in methods"
            className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'email'}
              onClick={() => handleSwitchTab('email')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-colors',
                activeTab === 'email'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
              Email
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'phone'}
              onClick={() => handleSwitchTab('phone')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-md py-2 text-sm font-medium transition-colors',
                activeTab === 'phone'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              )}
            >
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              Phone OTP
            </button>
          </div>

          {(submitError || authError) && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-relaxed text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle
                className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{submitError || authError}</span>
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="mb-5 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-3 text-xs leading-relaxed text-teal-900 flex items-start gap-2.5"
            >
              <Info
                className="h-4 w-4 text-[#0F766E] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{notice}</span>
            </div>
          )}

          {activeTab === 'email' ? (
            <div className="space-y-4">
              <form onSubmit={handleEmailSubmit} noValidate className="space-y-4">
                <Input
                  label="Email Address"
                  name="identifier"
                  type="email"
                  autoComplete="username"
                  required
                  placeholder="name@example.com"
                  value={values.identifier}
                  error={errors.identifier}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, identifier: e.target.value }))
                  }
                />

                <div className="space-y-1.5">
                  <Input
                    label="Password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    placeholder="Enter your password"
                    value={values.password}
                    error={errors.password}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, password: e.target.value }))
                    }
                  />
                  <div className="flex justify-end">
                    <Link
                      to="/forgot-password"
                      className="text-xs font-medium text-[#0F766E] hover:text-[#0D9488]"
                    >
                      Forgot password?
                    </Link>
                  </div>
                </div>

                <Button
                  type="submit"
                  fullWidth
                  size="lg"
                  loading={loading}
                  disabled={googleLoading}
                >
                  Sign In
                </Button>
              </form>

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                  <div className="w-full border-t border-slate-200" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-white px-3 text-xs text-slate-500">or</span>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                fullWidth
                size="lg"
                loading={googleLoading}
                disabled={loading}
                leftIcon={<GoogleMark />}
                onClick={handleGoogleSignIn}
              >
                Continue with Google
              </Button>
            </div>
          ) : !otpSentTo ? (
            <form onSubmit={handleSendOtp} noValidate className="space-y-4">
              <Input
                label="Mobile Number"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                placeholder="10-digit Indian or +919876543210"
                helperText="Standard SMS rates apply. Indian 10-digit numbers automatically use +91."
                value={phoneInput}
                error={phoneError}
                onChange={(e) => setPhoneInput(e.target.value)}
              />

              <Button type="submit" fullWidth size="lg" loading={loading}>
                Send Verification Code
              </Button>

              <p className="text-xs leading-relaxed text-slate-500">
                Requires Firebase Phone Authentication enabled in your project console
                (Blaze billing plan may be required for live SMS delivery).
              </p>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} noValidate className="space-y-4">
              <Input
                label="6-Digit OTP Code"
                name="otpCode"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                maxLength={6}
                placeholder="Enter 6-digit code"
                helperText={`Sent to ${otpSentTo}`}
                value={otpCode}
                error={otpCodeError}
                onChange={(e) =>
                  setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                }
              />

              <Button type="submit" fullWidth size="lg" loading={loading}>
                Verify &amp; Sign In
              </Button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => {
                    resetPhoneOtp();
                    setOtpSentTo(null);
                    setOtpCode('');
                    setOtpCodeError(undefined);
                    setNotice(null);
                  }}
                  className="font-medium text-slate-600 hover:text-slate-900"
                >
                  Change number
                </button>
                <button
                  type="button"
                  disabled={resendCooldown > 0 || loading}
                  onClick={() => {
                    void handleSendOtp({
                      preventDefault: () => undefined,
                    } as FormEvent<HTMLFormElement>);
                  }}
                  className={cn(
                    'font-medium',
                    resendCooldown > 0
                      ? 'text-slate-400 cursor-not-allowed'
                      : 'text-[#0F766E] hover:text-[#0D9488]'
                  )}
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}

          {/* Invisible reCAPTCHA mount target for Firebase Phone Auth */}
          <div id={RECAPTCHA_CONTAINER_ID} aria-hidden="true" />

          <div className="mt-6 pt-5 border-t border-slate-100 text-center text-sm text-slate-600">
            New patient?{' '}
            <Link
              to="/register"
              state={redirectFrom ? { from: redirectFrom } : undefined}
              className="font-medium text-[#0F766E] hover:text-[#0D9488]"
            >
              Create an account
            </Link>
          </div>
        </Card>

        <p className="text-center text-xs text-slate-500">
          No default or demo login accounts are seeded.
        </p>
      </div>
    </div>
  );
}
