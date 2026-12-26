import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Info, ShieldCheck } from 'lucide-react';
import { Button, Card, Input } from '../../components/ui';
import {
  AuthRegistrationRequiredError,
  formatFirebaseAuthError,
  useAuth,
} from '../../context/AuthContext';
import { getDefaultRouteForRole } from '../../utils/status';
import {
  completeProfileRegistrationSchema,
  extractFieldErrors,
  normalizePhone,
  registerSchema,
} from '../../utils/validation';
import type { RegisterFormValues } from '../../utils/validation';

interface RegisterLocationState {
  providerAuthenticated?: boolean;
  prefillName?: string;
  prefillEmail?: string;
  prefillPhone?: string;
  from?: string;
}

function getSafePatientRedirect(from: string | undefined): string {
  if (
    from &&
    from.startsWith('/') &&
    !from.startsWith('//') &&
    (from.startsWith('/book') || from.startsWith('/patient'))
  ) {
    return from;
  }
  return '/patient';
}

const DPDP_CONSENT_LABEL =
  'I consent to storing my contact details for appointment scheduling and reminders';

export function RegisterPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    registerPatient,
    completePatientRegistration,
    signInWithGoogle,
    firebaseConfigured,
  } = useAuth();

  const navState = (location.state as RegisterLocationState | null) ?? null;
  const isProviderCompletion = Boolean(navState?.providerAuthenticated);
  const redirectFrom = navState?.from;

  const [values, setValues] = useState<RegisterFormValues>({
    name: navState?.prefillName ?? '',
    phone: navState?.prefillPhone ?? '',
    email: navState?.prefillEmail ?? '',
    password: '',
    confirmPassword: '',
  });
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [errors, setErrors] = useState<
    Partial<Record<keyof RegisterFormValues, string>>
  >({});
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(
    isProviderCompletion
      ? 'Almost done — confirm your contact details and accept consent to finish creating your patient account.'
      : null
  );
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const missingConsent = !consentAccepted;

    if (isProviderCompletion) {
      const parsed = completeProfileRegistrationSchema.safeParse({
        name: values.name,
        phone: values.phone,
        email: values.email,
      });

      if (!parsed.success || missingConsent) {
        setErrors(parsed.success ? {} : extractFieldErrors(parsed.error));
        setConsentError(
          missingConsent
            ? 'Please check the consent box to store your contact details for appointment scheduling and reminders.'
            : null
        );
        setSubmitError(null);
        return;
      }

      setErrors({});
      setConsentError(null);
      setSubmitError(null);
      setNotice(null);
      setLoading(true);
      try {
        await completePatientRegistration({
          name: parsed.data.name,
          phone: normalizePhone(parsed.data.phone),
          ...(parsed.data.email ? { email: parsed.data.email } : {}),
          consentAccepted: true,
        });
        navigate(getSafePatientRedirect(redirectFrom), { replace: true });
      } catch (err) {
        setSubmitError(formatFirebaseAuthError(err, 'register'));
      } finally {
        setLoading(false);
      }
      return;
    }

    const parsed = registerSchema.safeParse(values);
    if (!parsed.success || missingConsent) {
      setErrors(parsed.success ? {} : extractFieldErrors(parsed.error));
      setConsentError(
        missingConsent
          ? 'Please check the consent box to store your contact details for appointment scheduling and reminders.'
          : null
      );
      setNotice(null);
      setSubmitError(null);
      return;
    }

    setErrors({});
    setConsentError(null);
    setSubmitError(null);

    if (!firebaseConfigured) {
      setNotice(
        'Registration details passed validation. Configure VITE_FIREBASE_* environment variables to create accounts via Firebase Authentication.'
      );
      return;
    }

    setNotice(null);
    setLoading(true);
    try {
      await registerPatient({
        name: parsed.data.name,
        phone: normalizePhone(parsed.data.phone),
        email: parsed.data.email,
        password: parsed.data.password,
        consentAccepted: true,
      });
      navigate(getSafePatientRedirect(redirectFrom), { replace: true });
    } catch (err) {
      setSubmitError(formatFirebaseAuthError(err, 'register'));
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleContinue = async () => {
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
      navigate(getDefaultRouteForRole(signedInUser.role), { replace: true });
    } catch (err) {
      if (err instanceof AuthRegistrationRequiredError) {
        setValues((prev) => ({
          ...prev,
          name: err.prefillName ?? prev.name,
          email: err.prefillEmail ?? prev.email,
          phone: err.prefillPhone ?? prev.phone,
        }));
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
        setNotice(err.message);
        return;
      }
      setSubmitError(formatFirebaseAuthError(err, 'google'));
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-[#FAFAF9]">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {isProviderCompletion ? 'Complete Registration' : 'Patient Registration'}
          </h1>
          <p className="text-sm text-slate-600">
            {isProviderCompletion
              ? 'Confirm your contact details to activate your patient profile.'
              : 'Create your account to request and track clinic appointments.'}
          </p>
        </div>

        <Card padding="lg">
          {submitError && (
            <div
              role="alert"
              className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs leading-relaxed text-rose-800 flex items-start gap-2.5"
            >
              <AlertCircle
                className="h-4 w-4 text-rose-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{submitError}</span>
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

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <Input
              label="Full Name"
              name="name"
              autoComplete="name"
              required
              placeholder="Your full name"
              value={values.name}
              error={errors.name}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, name: e.target.value }))
              }
            />

            <Input
              label="Mobile Number"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              placeholder="10-digit Indian or +919876543210"
              helperText="Indian 10-digit or international format (+country code)."
              value={values.phone}
              error={errors.phone}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, phone: e.target.value }))
              }
            />

            <Input
              label="Email Address"
              name="email"
              type="email"
              autoComplete="email"
              required={!isProviderCompletion}
              placeholder="you@example.com"
              value={values.email}
              error={errors.email}
              onChange={(e) =>
                setValues((prev) => ({ ...prev, email: e.target.value }))
              }
            />

            {!isProviderCompletion && (
              <>
                <Input
                  label="Password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  required
                  helperText="Minimum 8 characters."
                  value={values.password}
                  error={errors.password}
                  onChange={(e) =>
                    setValues((prev) => ({ ...prev, password: e.target.value }))
                  }
                />

                <Input
                  label="Confirm Password"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={values.confirmPassword}
                  error={errors.confirmPassword}
                  onChange={(e) =>
                    setValues((prev) => ({
                      ...prev,
                      confirmPassword: e.target.value,
                    }))
                  }
                />
              </>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <ShieldCheck
                  className="h-3.5 w-3.5 text-[#0F766E] shrink-0"
                  aria-hidden="true"
                />
                <span>DPDP Privacy Consent</span>
              </div>
              <label className="flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed cursor-pointer">
                <input
                  type="checkbox"
                  name="consentAccepted"
                  checked={consentAccepted}
                  aria-invalid={consentError ? true : undefined}
                  onChange={(e) => {
                    setConsentAccepted(e.target.checked);
                    if (e.target.checked) setConsentError(null);
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0F766E] focus:ring-[#0F766E]"
                />
                <span>{DPDP_CONSENT_LABEL}</span>
              </label>
              {consentError && (
                <p role="alert" className="text-xs font-medium text-rose-600">
                  {consentError}
                </p>
              )}
            </div>

            <Button
              type="submit"
              fullWidth
              size="lg"
              loading={loading}
              disabled={googleLoading}
            >
              {isProviderCompletion
                ? 'Save & Activate Account'
                : 'Create Patient Account'}
            </Button>
          </form>

          {!isProviderCompletion && (
            <>
              <div className="relative my-4">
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
                loading={googleLoading}
                disabled={loading}
                onClick={handleGoogleContinue}
              >
                Register with Google
              </Button>
            </>
          )}

          <div className="mt-6 pt-5 border-t border-slate-100 text-center text-sm text-slate-600">
            Already registered?{' '}
            <Link
              to="/login"
              state={redirectFrom ? { from: redirectFrom } : undefined}
              className="font-medium text-[#0F766E] hover:text-[#0D9488]"
            >
              Sign in
            </Link>
          </div>
        </Card>

        <p className="text-center text-xs text-slate-500">
          Only minimal contact details are collected. No medical records are stored in this portal.
        </p>
      </div>
    </div>
  );
}
