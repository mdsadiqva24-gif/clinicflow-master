# ClinicFlow — Security, Operations & Commercial Handover Checklist

Use this checklist for every per-clinic production deployment before signing off handover to the clinic owner.

---

## 1. Pre-Launch Security & Technical Verification

### Infrastructure & Isolation
- [ ] Dedicated Firebase/GCP project (or isolated named Firestore database) created exclusively for this clinic.
- [ ] Cloud Run deployed in `asia-south1` (Mumbai) with `NODE_ENV=production` and non-root container (`USER node`).
- [ ] `firestore.rules` and `firestore.indexes.json` deployed and verified in Firebase Console.
- [ ] Custom domain mapped with active managed TLS/SSL certificate and added to Firebase Authorized Domains.
- [ ] `APP_URL` (and `CORS_ALLOWED_ORIGINS` if needed) strictly set to the clinic's real HTTPS origin(s).

### Secrets & Zero Hardcoded Credentials
- [ ] Zero `.env` files, `.pem` private keys, or service account JSON files exist in Git or the Docker image.
- [ ] `VENDOR_KEY` (>= 16 high-entropy characters) and `LICENCE_PUBLIC_KEY` stored in Google Secret Manager and injected via `--set-secrets`.
- [ ] Ed25519 **private key** stored strictly offline in vendor custody (never on Cloud Run, never shared with the clinic).
- [ ] `CLINIC_ID` set on Cloud Run so licence tokens issued for another clinic cannot be replayed on this deployment.
- [ ] Temporary bootstrap owner password cleared from shell history/memory and rotated by the clinic owner after first login.

### Security Headers, Abuse Protection & RBAC
- [ ] `curl -I https://<clinic-domain>/api/v1/health` returns `200 OK` with:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()`
  - `Strict-Transport-Security: max-age=31536000; includeSubDomains`
  - `Content-Security-Policy` (strict `default-src 'none'` on `/api/*`; safe allowlist on HTML)
  - No `X-Powered-By` header
- [ ] Sliding-window rate limiters verified active (`X-RateLimit-Limit` / `X-RateLimit-Remaining` headers present on `/api/v1/*`).
- [ ] Staff accounts tested to confirm `/admin/*` and `/api/v1/licence/vendor/apply` return `403`/`401`.
- [ ] Zero demo/fake doctors, services, patients, or appointments exist in Firestore.

---

## 2. Backup & Restore Procedure (Cloud Firestore)

### Automated Backups
- Daily managed Firestore backups configured via `gcloud firestore backups schedules create --database="(default)" --recurrence=daily --retention=14d`.
- Verify latest backup timestamp monthly via:

```powershell
gcloud firestore backups list --filter="database:(default)"
```

### Point-in-Time / Snapshot Restore Procedure
1. **Never overwrite the live database directly without inspecting the backup first.** Restore into a new named Firestore database first:

```powershell
gcloud firestore databases restore `
  --source-backup="projects/$PROJECT_ID/locations/$REGION/backups/<BACKUP_ID>" `
  --destination-database="restore-verify-YYYYMMDD"
```

2. Verify appointment, doctor, service, and user counts in the restored database.
3. Either point `FIREBASE_DATABASE_ID=restore-verify-YYYYMMDD` on Cloud Run to cut over cleanly with minimal downtime, or export/re-import verified collections as needed.
4. Re-verify `/api/v1/health`, `/api/v1/public/site`, and a test booking after cutover.

---

## 3. Key Rotation Procedures

### Rotating `VENDOR_KEY` (Recommended Every 6–12 Months or on Staff Change)
1. Generate a new 32-byte random hex secret.
2. Add a new version in Secret Manager:
   ```powershell
   $NEW_VENDOR_KEY | gcloud secrets versions add clinicflow-vendor-key --data-file=-
   ```
3. Redeploy or update Cloud Run (`--update-secrets=VENDOR_KEY=clinicflow-vendor-key:latest`) to pick up the new version immediately.
4. Disable/destroy the previous Secret Manager version once verified.

### Rotating the Ed25519 Licence Key Pair (If Private Key Compromise Is Suspected)
1. Generate a new Ed25519 key pair offline: `npm run licence:cli -- keygen --out-dir .\vendor-keys-v2`.
2. Update Secret Manager secret `clinicflow-licence-pub` with the new public key and redeploy Cloud Run.
3. Issue a fresh signed licence token with `revision = currentRevision + 1` using the new private key and apply it via `POST /api/v1/licence/vendor/apply`.
4. Revoke/destroy the old offline private key safely.

---

## 4. Known v1 Scope & Technical Limitations (Communicate Clearly to Customer)

1. **No Online Payment Gateway (Out of Scope in v1):** Consultation fees are displayed for patient clarity and collected directly at the clinic. No Stripe/Razorpay checkout is included.
2. **No EMR / Clinical Records (Out of Scope in v1):** ClinicFlow intentionally stores only minimal appointment and contact fields (no prescriptions, lab reports, or diagnostic records) to minimize sensitive health data exposure.
3. **Firebase Phone OTP Requires Blaze Plan:** SMS OTP patient login requires the Firebase project to be on Blaze billing and Phone Authentication enabled in Firebase Console. Email/Password and Google sign-in work immediately once enabled.
4. **Live WhatsApp & SMS Delivery Require External Provider Approval:**
   - **India SMS (TRAI DLT):** Live promotional/transactional SMS in India requires the clinic to register a DLT Entity ID, Sender ID, and approved message templates with their SMS provider.
   - **WhatsApp Business Cloud API:** Requires a verified Meta Business account, approved phone number, and message templates.
   - Until configured, ClinicFlow logs notifications as `skipped_unconfigured` and completes all bookings normally.
5. **Rate Limiter Scope:** In-memory sliding-window rate limiters operate per Cloud Run container instance (sufficient for single-clinic traffic; multi-instance high-volume deployments can add Redis if ever required).
6. **Technical Privacy Controls vs. Legal Certification:** ClinicFlow implements technical DPDP-aligned controls (data minimization, explicit consent timestamp recording, self-service account deletion with appointment PII anonymization, non-PII audit logs). Formal legal compliance sign-off remains the clinic operator's responsibility.

---

## 5. Customer Handover Sign-Off Checklist

- [ ] Clinic URL (`https://<clinic-domain>`) verified live on Desktop and Mobile (Android/iOS).
- [ ] Clinic Owner signed in, changed temporary password, and completed all 7 steps of `/admin/setup`.
- [ ] Owner verified live booking flow on `/book` (booked a test slot with their own phone, verified it appeared in `/admin/appointments` and `/staff`, then cancelled it so production starts clean).
- [ ] Owner & front-desk staff received `docs/OWNER_AND_STAFF_GUIDE.md`.
- [ ] Commercial licence status verified `active` in `/admin` (with vendor renewal contact shared offline).
- [ ] Daily Firestore backup schedule confirmed active.
- [ ] Handover signed off by:
  - **Vendor Engineer:** _______________________ **Date:** ____________
  - **Clinic Owner / Representative:** _______________________ **Date:** ____________
