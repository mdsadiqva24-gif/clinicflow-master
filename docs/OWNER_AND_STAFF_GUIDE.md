# ClinicFlow — Clinic Owner, Doctor & Front-Desk Staff Guide

Welcome to **ClinicFlow**! This plain-language handbook covers everything clinic owners, doctors, nurses, and front-desk helpers need to set up your clinic website and manage daily appointments with confidence.

---

## 1. Signing In for the First Time (Clinic Owner / Doctor)

1. Open your clinic's website address and click **Sign In** (or visit `/login`).
2. Sign in with the **Email** and **Temporary Password** shared during onboarding.
3. We recommend updating your password via **Forgot Password** on `/login` right after your first sign-in.
4. You will be taken directly to the **Owner & Doctor Dashboard** (`/admin`).

---

## 2. Completing the 7-Step Setup Wizard (`/admin/setup`)

Your clinic site starts completely clean with no placeholder doctors, services, or fake appointments. Follow the guided 7-step Setup Wizard once to go live:

1. **Clinic Details:** Enter your clinic name, tagline, mobile number, WhatsApp number, email, clinic address, and registration number (optional).
2. **Doctors:** Add each doctor with their name, qualifications (e.g., *MBBS, MD*), specialization, years of experience, short bio, and photo link.
3. **Consultation Services:** Add the visit types patients can book (e.g., *General Consultation — 15 min — ₹500*, *Follow-up — 10 min — ₹300*). Link each service to the doctor(s) who perform it.
4. **Clinic Hours & Slot Rules:** Set your working days, opening and closing times, lunch/evening breaks, holidays, default slot duration, buffer minutes, advance booking window, and whether new online bookings are **Auto-Confirmed** or require **Manual Approval**.
5. **Front-Desk Staff (Optional):** Invite nurses, receptionists, or helpers and choose only the exact permissions each person needs (for example, *Mark Arrived* and *Create Walk-In*).
6. **Clinic Website & Branding:** Customize your primary brand color, font style, welcome heading, about section, clinic gallery photos, and Google Maps location link.
7. **Review & Publish:** Click **Publish Website**. Your public clinic website (`/`) and online booking page (`/book`) go live immediately.

You can update any of these settings later from the left-hand menu in `/admin`.

---

## 3. Daily Appointment Workflow (`/admin/appointments`)

### Appointment Status Flow

Every appointment moves cleanly through these stages:
- **Pending** *(only when Manual Approval is turned on)* -> Owner/Doctor clicks **Confirm** or **Cancel**.
- **Confirmed** -> Front desk clicks **Mark Arrived** when the patient checks in (or **No-Show** / **Cancel** if they do not attend).
- **Arrived** -> Doctor or authorized staff clicks **Mark Completed** once the consultation finishes.
- **Completed / Cancelled / No-Show** -> Final state (cancelling a future visit immediately frees that slot for another patient).

### Adding Walk-In Patients
1. Open **Appointments** (`/admin/appointments`) and click **Add Walk-In**.
2. Choose the service, doctor, date, and open time slot, then enter the patient's name and mobile number.
3. Click **Book Walk-In** — the slot is reserved immediately using the same conflict-free booking engine as online patients, so double-bookings cannot happen.

### Exporting Records (CSV)
- Open **Appointments** (`/admin/appointments`) and click **Export CSV** to download a spreadsheet of your filtered appointments for accounting or offline clinic records.
- Even if your clinic licence is ever paused/suspended, your Owner Dashboard remains open in read-only mode so you can always view and export your clinic's existing data.

---

## 4. Editing Your Clinic Website Safely (`/admin/website` & `/admin/gallery`)

- Open **Website Editor** (`/admin/website`) to update your clinic's headline, intro text, about story, buttons, theme color, or font.
- Open **Gallery** (`/admin/gallery`) to add or reorder HTTPS links to photos of your clinic reception, waiting area, or equipment.
- Use **Save Draft** to save work in progress without changing the live site, or **Publish Changes** to make updates visible to patients immediately.
- *Safety built in:* You cannot accidentally break the website layout — all formatting is structured safely and automatically works on mobile phones, tablets, and desktops.

---

## 5. Notifications Settings (`/admin/notifications`)

- Open **Notifications** (`/admin/notifications`) to see which channels (WhatsApp, SMS, Email) are connected on your server.
- Customize the plain-text wording of booking confirmation, cancellation, reschedule, and reminder messages using placeholders like `{{patientName}}`, `{{doctorName}}`, `{{date}}`, and `{{time}}`.
- Review the **Recent Delivery Logs** table to verify sent messages or see if a channel is not yet configured.

---

## 6. Nurse, Receptionist & Helper Desk (`/staff`)

Front-desk staff sign in through `/login` and are automatically taken to the simplified **Staff Desk** (`/staff`) designed specifically for fast reception check-ins:

- **Today's Queue (`/staff`):** Shows only the essential check-in details (time, patient name, mobile number, doctor, service, and status) with one-tap buttons for **Mark Arrived**, **Mark Completed**, **No-Show**, or **Cancel** (based on the permissions granted by the clinic owner).
- **Search & Switch Dates:** Filter by patient name or mobile number, or toggle between **Today** and **Upcoming**.
- **Walk-In Booking (`/staff/walk-in`):** Quickly book walk-in patients into live open slots (if the owner granted *Create Walk-In* permission).
- **Privacy & Focus by Design:** Staff accounts cannot edit the clinic website, doctor profiles, clinic settings, staff permissions, or view private patient account emails.

---

## 7. What Patients Experience

1. Patients visit your clinic website, tap **Book Appointment** (`/book`), pick a service, doctor, date, and live open time slot, and confirm in under 2 minutes. Fees are paid at the clinic.
2. Patients can sign in to their **Patient Portal** (`/patient`) anytime to see upcoming visits, reschedule to another open slot, cancel (within your clinic's cancellation grace hours), update their contact details, or request self-service account deletion from **My Profile**.
