import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Info } from 'lucide-react';
import { Button, Card, Input } from '../../components/ui';
import { formatFirebaseAuthError, useAuth } from '../../context/AuthContext';
import { extractFieldErrors, forgotPasswordSchema } from '../../utils/validation';

export function ForgotPasswordPage() {
  const { sendPasswordReset, firebaseConfigured } = useAuth();
  const [email, setEmail] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setFieldError(extractFieldErrors(parsed.error).email);
      setSubmitError(null);
      setNotice(null);
      setSubmitted(false);
      return;
    }

    setFieldError(undefined);
    setSubmitError(null);
    setSubmitted(false);

    if (!firebaseConfigured) {
      setNotice(
        'Email format validated. Configure VITE_FIREBASE_* environment variables to send password reset links via Firebase Authentication.'
      );
      return;
    }

    setNotice(null);
    setLoading(true);
    try {
      await sendPasswordReset(parsed.data.email);
      setSubmitted(true);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      // Avoid enumerating whether an email exists
      if (code === 'auth/user-not-found') {
        setSubmitted(true);
      } else {
        setSubmitError(formatFirebaseAuthError(err, 'reset'));
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 bg-[#FAFAF9]">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Reset your password
          </h1>
          <p className="text-sm text-slate-600">
            Enter your registered email address and we will send a password reset link.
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

          {submitted ? (
            <div className="space-y-5">
              <div
                role="status"
                className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3.5 text-sm leading-relaxed text-emerald-900 flex items-start gap-3"
              >
                <CheckCircle2
                  className="h-5 w-5 text-emerald-600 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-medium">Check your inbox</p>
                  <p className="text-xs text-emerald-800">
                    If an account exists for <span className="font-medium">{email.trim()}</span>, a
                    password reset link has been sent. Please also check your spam folder.
                  </p>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                fullWidth
                onClick={() => {
                  setSubmitted(false);
                  setEmail('');
                }}
              >
                Send another reset link
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <Input
                label="Email Address"
                name="email"
                type="email"
                autoComplete="email"
                required
                placeholder="you@example.com"
                value={email}
                error={fieldError}
                onChange={(e) => setEmail(e.target.value)}
              />

              <Button type="submit" fullWidth size="lg" loading={loading}>
                Send Reset Link
              </Button>
            </form>
          )}

          <div className="mt-6 pt-5 border-t border-slate-100 text-center">
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0F766E] hover:text-[#0D9488]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Sign In
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
