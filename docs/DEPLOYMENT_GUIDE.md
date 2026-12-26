# ClinicFlow — Per-Clinic Production Deployment Guide (Windows PowerShell + Google Cloud Run)

This guide walks a vendor engineer through deploying a brand-new, isolated **single-clinic** ClinicFlow instance in **Google Cloud Run (`asia-south1`, Mumbai)** backed by **Firebase Authentication** and **Cloud Firestore**.

Every clinic customer gets its own Firebase/GCP project (or isolated database), its own Cloud Run service, and its own signed Ed25519 licence token. **Zero demo data** and **zero hardcoded secrets** exist in the codebase.

---

## 1. Prerequisites (Windows PowerShell)

Install the following tools on your workstation:
- **Node.js 22 LTS** (`node -v`)
- **Google Cloud CLI (`gcloud`)** (`gcloud --version`)
- **Firebase CLI** (`npm install -g firebase-tools` -> `firebase --version`)

Authenticate with Google Cloud & Firebase:

```powershell
gcloud auth login
gcloud auth application-default login
firebase login
```

---

## 2. Create & Configure the Clinic's GCP / Firebase Project

Set per-clinic variables in PowerShell (replace with the customer clinic's real identifiers):

```powershell
$PROJECT_ID   = "clinicflow-sunrise-prod"      # Globally unique GCP/Firebase project ID
$REGION       = "asia-south1"                  # Mumbai region (lowest latency for India)
$SERVICE_NAME = "clinicflow-sunrise"           # Cloud Run service name
$CLINIC_ID    = "sunrise-dental"               # Pinned clinic ID for Ed25519 licencing
$REPO_NAME    = "clinicflow"                   # Artifact Registry repo
```

1. **Create the project** in Firebase Console (`https://console.firebase.google.com`) or via `gcloud projects create $PROJECT_ID`, and upgrade it to the **Blaze (pay-as-you-go)** plan.
   - *Note:* Blaze is required for Cloud Run, Cloud Build, scheduled Firestore backups, and live Firebase Phone OTP SMS delivery.
2. **Set active project and enable required APIs**:

```powershell
gcloud config set project $PROJECT_ID
gcloud services enable `
  run.googleapis.com `
  cloudbuild.googleapis.com `
  artifactregistry.googleapis.com `
  secretmanager.googleapis.com `
  firestore.googleapis.com `
  identitytoolkit.googleapis.com
```

3. **Create the Firestore database in `asia-south1`** (Native mode):

```powershell
gcloud firestore databases create `
  --location=$REGION `
  --type=firestore-native
```

4. **Enable Firebase Authentication sign-in providers** in Firebase Console -> **Authentication -> Sign-in method**:
   - **Email/Password** (Required for Owner/Doctor/Staff + Patient email login)
   - **Google** (Recommended for fast patient sign-in)
   - **Phone** (Optional — requires Blaze plan; configure authorized domains under Authentication -> Settings)
5. **Register a Web App** in Firebase Console -> **Project Settings -> Your apps -> Web** and copy the public client config values (`apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`).

---

## 3. Deploy Firestore Security Rules & Composite Indexes

From the ClinicFlow repository root:

```powershell
firebase use $PROJECT_ID
firebase deploy --only firestore:rules,firestore:indexes
```

Verify in Firebase Console -> Firestore -> Rules & Indexes that `firestore.rules` and `firestore.indexes.json` are active.

---

## 4. Generate Vendor Ed25519 Licence Keys & Store Secrets

### 4.1 Generate Ed25519 Key Pair (Vendor Offline Custody)

Run once per vendor (or per clinic if using per-clinic keys):

```powershell
npm run licence:cli -- keygen --out-dir .\vendor-keys
```

> **CRITICAL:** Store `vendor-keys\vendor-private.pem` **strictly offline** in a secure password manager or hardware vault. **Never commit it to Git or upload it to Cloud Run.**

### 4.2 Generate a High-Entropy `VENDOR_KEY`

```powershell
$VENDOR_KEY = -join ((1..32) | ForEach-Object { "{0:x2}" -f (Get-Random -Maximum 256) })
$LICENCE_PUBLIC_KEY = (Get-Content .\vendor-keys\vendor-public.pem -Raw).Trim()
```

### 4.3 Store Sensitive Secrets in Google Secret Manager

```powershell
$VENDOR_KEY | gcloud secrets create clinicflow-vendor-key --data-file=-
$LICENCE_PUBLIC_KEY | gcloud secrets create clinicflow-licence-pub --data-file=-
```

Grant the Cloud Run runtime service account access to read those secrets:

```powershell
$PROJECT_NUMBER = (gcloud projects describe $PROJECT_ID --format="value(projectNumber)")
$RUNTIME_SA = "$PROJECT_NUMBER-compute@developer.gserviceaccount.com"

gcloud secrets add-iam-policy-binding clinicflow-vendor-key `
  --member="serviceAccount:$RUNTIME_SA" `
  --role="roles/secretmanager.secretAccessor"

gcloud secrets add-iam-policy-binding clinicflow-licence-pub `
  --member="serviceAccount:$RUNTIME_SA" `
  --role="roles/secretmanager.secretAccessor"

gcloud projects add-iam-policy-binding $PROJECT_ID `
  --member="serviceAccount:$RUNTIME_SA" `
  --role="roles/datastore.user"

gcloud projects add-iam-policy-binding $PROJECT_ID `
  --member="serviceAccount:$RUNTIME_SA" `
  --role="roles/firebaseauth.admin"
```

*(Optional)* If the clinic enables live WhatsApp, SMS, or Email delivery, store those API tokens in Secret Manager as well (`WHATSAPP_API_TOKEN`, `TWILIO_AUTH_TOKEN`, `SMS_API_KEY`, `EMAIL_API_KEY`). If left unconfigured, notifications safely log `skipped_unconfigured` and never block bookings.

---

## 5. Build & Deploy Container to Google Cloud Run (`asia-south1`)

### 5.1 Create Artifact Registry Repository (once per project)

```powershell
gcloud artifacts repositories create $REPO_NAME `
  --repository-format=docker `
  --location=$REGION `
  --description="ClinicFlow production images"
```

### 5.2 Build the Multi-Stage Production Image

Pass the clinic's public Firebase Web App configuration as Docker build args (never secrets):

```powershell
$IMAGE_URI = "$REGION-docker.pkg.dev/$PROJECT_ID/$REPO_NAME/$SERVICE_NAME`:v1.0.0"

$VITE_API_KEY      = "<firebase-web-api-key>"
$VITE_AUTH_DOMAIN  = "$PROJECT_ID.firebaseapp.com"
$VITE_STORAGE      = "$PROJECT_ID.firebasestorage.app"
$VITE_SENDER_ID    = "<messaging-sender-id>"
$VITE_APP_ID       = "<firebase-web-app-id>"

gcloud builds submit `
  --tag $IMAGE_URI `
  --substitutions="_IMAGE=$IMAGE_URI" `
  --config - . << @"
steps:
  - name: 'gcr.io/cloud-builders/docker'
    args:
      - 'build'
      - '--build-arg'
      - 'VITE_FIREBASE_API_KEY=$VITE_API_KEY'
      - '--build-arg'
      - 'VITE_FIREBASE_AUTH_DOMAIN=$VITE_AUTH_DOMAIN'
      - '--build-arg'
      - 'VITE_FIREBASE_PROJECT_ID=$PROJECT_ID'
      - '--build-arg'
      - 'VITE_FIREBASE_STORAGE_BUCKET=$VITE_STORAGE'
      - '--build-arg'
      - 'VITE_FIREBASE_MESSAGING_SENDER_ID=$VITE_SENDER_ID'
      - '--build-arg'
      - 'VITE_FIREBASE_APP_ID=$VITE_APP_ID'
      - '-t'
      - '$IMAGE_URI'
      - '.'
images:
  - '$IMAGE_URI'
"@
```

### 5.3 Deploy to Cloud Run (`asia-south1`)

```powershell
gcloud run deploy $SERVICE_NAME `
  --image $IMAGE_URI `
  --region $REGION `
  --platform managed `
  --allow-unauthenticated `
  --port 8080 `
  --memory 512Mi `
  --cpu 1 `
  --min-instances 0 `
  --max-instances 5 `
  --set-env-vars "NODE_ENV=production,CLINIC_TIMEZONE=Asia/Kolkata,FIREBASE_PROJECT_ID=$PROJECT_ID,CLINIC_ID=$CLINIC_ID" `
  --set-secrets "VENDOR_KEY=clinicflow-vendor-key:latest,LICENCE_PUBLIC_KEY=clinicflow-licence-pub:latest"
```

Capture the deployed Cloud Run URL and update `APP_URL` (for strict CORS allowlisting):

```powershell
$SERVICE_URL = (gcloud run services describe $SERVICE_NAME --region $REGION --format="value(status.url)")

gcloud run services update $SERVICE_NAME `
  --region $REGION `
  --update-env-vars "APP_URL=$SERVICE_URL"
```

Verify health endpoint and security headers:

```powershell
Invoke-WebRequest -Uri "$SERVICE_URL/api/v1/health" | Select-Object StatusCode, Content
```

---

## 6. Bootstrap the Initial Clinic Owner Account

Run `scripts/bootstrap-owner.ts` from your secure workstation using Application Default Credentials. Pass credentials via environment variables so passwords never enter command history:

```powershell
$env:FIREBASE_PROJECT_ID = $PROJECT_ID
$env:CLINIC_ID           = $CLINIC_ID
$env:OWNER_EMAIL         = "doctor@sunriseclinic.in"
$env:OWNER_PASSWORD      = Read-Host "Enter temporary strong owner password (min 10 chars)"
$env:OWNER_NAME          = "Dr. Kavita Rao"
$env:OWNER_PHONE         = "+919820001111"

npm run owner:bootstrap

# Clear temporary secret from shell memory immediately
Remove-Item Env:OWNER_PASSWORD
```

This creates the owner in Firebase Auth and writes `users/{uid}` with `role: "owner"` and `active: true`.

---

## 7. Issue & Apply the Clinic's Initial Ed25519 Licence Token

Generate the signed activation payload using your **offline** vendor private key (`revision: 1`):

```powershell
$LICENCE_JSON = npm run licence:cli -- issue `
  --clinic $CLINIC_ID `
  --status active `
  --days 365 `
  --revision 1 `
  --plan "ClinicFlow Annual" `
  --private-key .\vendor-keys\vendor-private.pem | Out-String
```

Apply the signed token to the clinic's live Cloud Run deployment:

```powershell
Invoke-RestMethod `
  -Method Post `
  -Uri "$SERVICE_URL/api/v1/licence/vendor/apply" `
  -Headers @{ "x-vendor-key" = $VENDOR_KEY; "Content-Type" = "application/json" } `
  -Body $LICENCE_JSON
```

### Suspending or Renewing a Licence Later

Always increment `--revision` strictly above the previous applied revision (anti-replay protection):
- **Suspend:** `--status suspended --revision 2` (blocks new bookings immediately; owner retains read-only dashboard & CSV export access)
- **Renew / Reactivate:** `--status active --days 365 --revision 3`

---

## 8. Attach a Custom Domain with Managed SSL

1. Map the clinic's custom domain (e.g. `appointments.sunriseclinic.in`) in Cloud Run:

```powershell
gcloud beta run domain-mappings create `
  --service $SERVICE_NAME `
  --domain appointments.sunriseclinic.in `
  --region $REGION
```

2. Add the printed DNS records (`A`/`AAAA` or `CNAME`) at the clinic's domain registrar. Google Cloud Run automatically provisions and renews the TLS/SSL certificate once DNS propagates.
3. Update `APP_URL` and `CORS_ALLOWED_ORIGINS` on Cloud Run and add the custom domain to **Firebase Console -> Authentication -> Settings -> Authorized domains**:

```powershell
gcloud run services update $SERVICE_NAME `
  --region $REGION `
  --update-env-vars "APP_URL=https://appointments.sunriseclinic.in,CORS_ALLOWED_ORIGINS=$SERVICE_URL"
```

---

## 9. Configure Automated Daily Firestore Backups

Enable Google Cloud managed daily Firestore backup schedules (retained for 14 days):

```powershell
gcloud firestore backups schedules create `
  --database="(default)" `
  --recurrence=daily `
  --retention=14d
```

Verify scheduled backups:

```powershell
gcloud firestore backups schedules list --database="(default)"
```
