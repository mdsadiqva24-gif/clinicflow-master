import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  RecaptchaVerifier,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import type { ConfirmationResult } from 'firebase/auth';
import type { AuthUser } from '../types';
import {
  getFirebaseClientAuth,
  isFirebaseClientConfigured,
} from '../lib/firebase';
import { api, ApiError } from '../lib/api';

export interface RegisterPatientAuthInput {
  name: string;
  phone: string;
  email: string;
  password: string;
  consentAccepted: true;
}

export interface CompletePatientRegistrationInput {
  name: string;
  phone: string;
  email?: string;
  consentAccepted: true;
}

export class AuthRegistrationRequiredError extends Error {
  public readonly prefillName?: string;
  public readonly prefillEmail?: string;
  public readonly prefillPhone?: string;

  constructor(details: {
    message: string;
    prefillName?: string;
    prefillEmail?: string;
    prefillPhone?: string;
  }) {
    super(details.message);
    this.name = 'AuthRegistrationRequiredError';
    this.prefillName = details.prefillName;
    this.prefillEmail = details.prefillEmail;
    this.prefillPhone = details.prefillPhone;
  }
}

export function formatFirebaseAuthError(err: unknown, context: 'login' | 'google' | 'phone' | 'reset' | 'register'): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your details and try again.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Please sign in instead.';
    case 'auth/weak-password':
      return 'Choose a stronger password (at least 8 characters).';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was cancelled before completing.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
    case 'auth/operation-not-allowed':
      return context === 'phone'
        ? 'Phone OTP sign-in is not enabled yet in Firebase Console. Enable Phone Authentication (Blaze plan may be required for SMS) or sign in with Email / Google.'
        : 'This sign-in method is not enabled yet in Firebase Console.';
    case 'auth/billing-not-enabled':
      return 'Phone OTP requires an upgraded Firebase billing plan (Blaze) for SMS delivery. Please sign in with Email or Google until SMS billing is enabled.';
    case 'auth/captcha-check-failed':
      return 'Security verification failed. Please reload the page and try again.';
    case 'auth/invalid-phone-number':
      return 'Enter a valid mobile number in 10-digit Indian or international format (e.g. +919876543210).';
    case 'auth/invalid-verification-code':
      return 'The verification code is incorrect. Please check the SMS and try again.';
    case 'auth/code-expired':
      return 'This verification code has expired. Please request a new OTP.';
    case 'auth/too-many-requests':
    case 'auth/quota-exceeded':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting authentication services. Check your connection and try again.';
    default:
      if (err instanceof ApiError) {
        return err.message;
      }
      if (context === 'phone') {
        return 'Unable to complete Phone OTP verification. Please check your number or use Email / Google sign-in.';
      }
      if (context === 'google') {
        return 'Unable to complete Google sign-in. Please try again.';
      }
      if (context === 'reset') {
        return 'Unable to send the password reset email. Please try again.';
      }
      if (context === 'register') {
        return 'Unable to create your account. Please try again.';
      }
      return 'Unable to sign in. Check your credentials and try again.';
  }
}

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  firebaseConfigured: boolean;
  authError: string | null;
  setUser: (user: AuthUser | null) => void;
  signInWithEmail: (email: string, password: string) => Promise<AuthUser>;
  signInWithGoogle: () => Promise<AuthUser>;
  sendPhoneOtp: (phoneE164: string, recaptchaContainerId: string) => Promise<void>;
  confirmPhoneOtp: (code: string) => Promise<AuthUser>;
  resetPhoneOtp: () => void;
  sendPasswordReset: (email: string) => Promise<void>;
  registerPatient: (input: RegisterPatientAuthInput) => Promise<AuthUser>;
  completePatientRegistration: (
    input: CompletePatientRegistrationInput
  ) => Promise<AuthUser>;
  refreshProfile: () => Promise<AuthUser | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(isFirebaseClientConfigured);
  const [authError, setAuthError] = useState<string | null>(null);

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const confirmationRef = useRef<ConfirmationResult | null>(null);

  const resetPhoneOtp = useCallback(() => {
    confirmationRef.current = null;
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // Ignore clear errors if container has already unmounted
      }
      recaptchaRef.current = null;
    }
  }, []);

  const fetchServerProfile = useCallback(
    async (idToken?: string): Promise<AuthUser | null> => {
      try {
        const res = await api.getMe(idToken);
        setAuthError(null);
        setUser(res.user);
        return res.user;
      } catch (err) {
        if (err instanceof ApiError) {
          if (err.code === 'ACCOUNT_REVOKED') {
            setAuthError(err.message);
            const auth = getFirebaseClientAuth();
            if (auth) await signOut(auth);
          } else if (err.statusCode === 401) {
            setAuthError(null);
          } else {
            setAuthError(err.message);
          }
        }
        setUser(null);
        return null;
      }
    },
    []
  );

  useEffect(() => {
    const auth = getFirebaseClientAuth();
    if (!auth) {
      setLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setUser(null);
        setLoading(false);
        return;
      }

      const token = await firebaseUser.getIdToken();
      await fetchServerProfile(token);
      setLoading(false);
    });

    return () => {
      unsubscribe();
      resetPhoneOtp();
    };
  }, [fetchServerProfile, resetPhoneOtp]);

  const resolveOrPromptRegistration = useCallback(
    async (firebaseUser: {
      getIdToken: (forceRefresh?: boolean) => Promise<string>;
      displayName?: string | null;
      email?: string | null;
      phoneNumber?: string | null;
    }): Promise<AuthUser> => {
      const token = await firebaseUser.getIdToken(true);
      try {
        const res = await api.getMe(token);
        setUser(res.user);
        return res.user;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'USER_PROFILE_NOT_FOUND') {
          throw new AuthRegistrationRequiredError({
            message:
              'Complete your contact details and accept the clinic privacy consent to finish creating your patient account.',
            prefillName: firebaseUser.displayName ?? undefined,
            prefillEmail: firebaseUser.email ?? undefined,
            prefillPhone: firebaseUser.phoneNumber ?? undefined,
          });
        }
        throw err;
      }
    },
    []
  );

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<AuthUser> => {
      const auth = getFirebaseClientAuth();
      if (!auth) {
        throw new Error(
          'Firebase client environment variables (VITE_FIREBASE_*) are not configured yet.'
        );
      }

      setAuthError(null);
      const credential = await signInWithEmailAndPassword(auth, email, password);
      const token = await credential.user.getIdToken(true);
      const res = await api.getMe(token);
      setUser(res.user);
      return res.user;
    },
    []
  );

  const signInWithGoogle = useCallback(async (): Promise<AuthUser> => {
    const auth = getFirebaseClientAuth();
    if (!auth) {
      throw new Error(
        'Firebase client environment variables (VITE_FIREBASE_*) are not configured yet.'
      );
    }

    setAuthError(null);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    return resolveOrPromptRegistration(credential.user);
  }, [resolveOrPromptRegistration]);

  const sendPhoneOtp = useCallback(
    async (phoneE164: string, recaptchaContainerId: string): Promise<void> => {
      const auth = getFirebaseClientAuth();
      if (!auth) {
        throw new Error(
          'Firebase client environment variables (VITE_FIREBASE_*) are not configured yet.'
        );
      }

      setAuthError(null);
      resetPhoneOtp();

      const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, {
        size: 'invisible',
      });
      recaptchaRef.current = verifier;

      try {
        const confirmation = await signInWithPhoneNumber(auth, phoneE164, verifier);
        confirmationRef.current = confirmation;
      } catch (err) {
        resetPhoneOtp();
        throw err;
      }
    },
    [resetPhoneOtp]
  );

  const confirmPhoneOtp = useCallback(
    async (code: string): Promise<AuthUser> => {
      if (!confirmationRef.current) {
        throw new Error('Request an OTP code first before verifying.');
      }
      setAuthError(null);
      const credential = await confirmationRef.current.confirm(code);
      resetPhoneOtp();
      return resolveOrPromptRegistration(credential.user);
    },
    [resetPhoneOtp, resolveOrPromptRegistration]
  );

  const sendPasswordReset = useCallback(async (email: string): Promise<void> => {
    const auth = getFirebaseClientAuth();
    if (!auth) {
      throw new Error(
        'Firebase client environment variables (VITE_FIREBASE_*) are not configured yet.'
      );
    }
    await sendPasswordResetEmail(auth, email);
  }, []);

  const registerPatient = useCallback(
    async (input: RegisterPatientAuthInput): Promise<AuthUser> => {
      const auth = getFirebaseClientAuth();
      if (!auth) {
        throw new Error(
          'Firebase client environment variables (VITE_FIREBASE_*) are not configured yet.'
        );
      }

      setAuthError(null);
      const credential = await createUserWithEmailAndPassword(
        auth,
        input.email,
        input.password
      );
      const token = await credential.user.getIdToken(true);
      const res = await api.registerPatient(
        {
          name: input.name,
          phone: input.phone,
          email: input.email,
          consentAccepted: input.consentAccepted,
        },
        token
      );
      setUser(res.user);
      return res.user;
    },
    []
  );

  const completePatientRegistration = useCallback(
    async (input: CompletePatientRegistrationInput): Promise<AuthUser> => {
      const auth = getFirebaseClientAuth();
      if (!auth?.currentUser) {
        throw new Error('Please sign in first to complete your registration.');
      }

      setAuthError(null);
      const token = await auth.currentUser.getIdToken(true);
      const res = await api.registerPatient(
        {
          name: input.name,
          phone: input.phone,
          ...(input.email ? { email: input.email } : {}),
          consentAccepted: input.consentAccepted,
        },
        token
      );
      setUser(res.user);
      return res.user;
    },
    []
  );

  const refreshProfile = useCallback(async (): Promise<AuthUser | null> => {
    const auth = getFirebaseClientAuth();
    if (!auth?.currentUser) return null;
    const token = await auth.currentUser.getIdToken(true);
    return fetchServerProfile(token);
  }, [fetchServerProfile]);

  const logout = useCallback(async () => {
    resetPhoneOtp();
    const auth = getFirebaseClientAuth();
    if (auth) {
      await signOut(auth);
    }
    setUser(null);
    setAuthError(null);
  }, [resetPhoneOtp]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      firebaseConfigured: isFirebaseClientConfigured,
      authError,
      setUser,
      signInWithEmail,
      signInWithGoogle,
      sendPhoneOtp,
      confirmPhoneOtp,
      resetPhoneOtp,
      sendPasswordReset,
      registerPatient,
      completePatientRegistration,
      refreshProfile,
      logout,
    }),
    [
      user,
      loading,
      authError,
      signInWithEmail,
      signInWithGoogle,
      sendPhoneOtp,
      confirmPhoneOtp,
      resetPhoneOtp,
      sendPasswordReset,
      registerPatient,
      completePatientRegistration,
      refreshProfile,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return context;
}
