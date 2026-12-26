import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BriefcaseMedical,
  CalendarClock,
  MessageCircle,
  Phone,
  ShieldCheck,
  Stethoscope,
  Users,
} from 'lucide-react';
import { Button, Card, EmptyState, Skeleton } from '../../components/ui';
import { usePublicClinic } from '../../hooks/usePublicClinic';
import { SectionRenderer } from '../../components/public/SectionRenderer';
import { DoctorCard } from '../../components/public/DoctorCard';
import { ServiceCard } from '../../components/public/ServiceCard';
import { GalleryLightbox } from '../../components/public/GalleryLightbox';
import type { PublicGalleryItem } from '../../types/public';
import { buildWhatsAppUrl } from '../../utils/safeUrl';

const SETUP_STEPS = [
  {
    number: '01',
    title: 'Configure clinic profile & doctors',
    description:
      'Add clinic contact details, consultation hours, services, and profiles for up to five doctors from the admin dashboard.',
  },
  {
    number: '02',
    title: 'Publish real-time appointment slots',
    description:
      'Patients view verified doctor availability online and request visits without phone tag or double-booking.',
  },
  {
    number: '03',
    title: 'Manage daily arrivals at the front desk',
    description:
      'Nurses and helpers check in walk-ins, mark arrivals, and keep the daily queue moving from a simplified view.',
  },
] as const;

export function HomePage() {
  const navigate = useNavigate();
  const { profile, sections, doctors, services, loading } = usePublicClinic();
  const [lightboxState, setLightboxState] = useState<{
    items: PublicGalleryItem[];
    index: number | null;
  }>({ items: [], index: null });

  if (loading && !profile && sections.length === 0) {
    return (
      <div className="bg-[#FAFAF9]">
        <div className="border-b border-[#E2E8F0] bg-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 space-y-6">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-14 w-full max-w-2xl" />
            <Skeleton className="h-6 w-full max-w-xl" />
            <div className="flex gap-3 pt-2">
              <Skeleton className="h-12 w-44" rounded="lg" />
              <Skeleton className="h-12 w-28" rounded="lg" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Render published CMS sections safely when configured by the clinic owner
  if (sections.length > 0) {
    return (
      <div className="bg-[#FAFAF9]">
        <SectionRenderer
          sections={sections}
          profile={profile}
          doctors={doctors}
          services={services}
          onOpenGalleryItem={(items, index) => setLightboxState({ items, index })}
        />
        <GalleryLightbox
          items={lightboxState.items}
          activeIndex={lightboxState.index}
          onClose={() => setLightboxState({ items: [], index: null })}
          onChangeIndex={(index) =>
            setLightboxState((prev) => ({ ...prev, index }))
          }
        />
      </div>
    );
  }

  // Clean zero-demo-data default Home view before CMS sections are published
  const whatsAppUrl = buildWhatsAppUrl(
    profile?.whatsappPhone ?? profile?.phone,
    profile?.name ? `Hello ${profile.name}, I would like to ask about appointments.` : undefined
  );

  return (
    <div className="bg-[#FAFAF9]">
      {/* Hero Section */}
      <section className="border-b border-[#E2E8F0] bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-7 space-y-6">
              <p className="text-sm font-medium text-[#0F766E]">
                {profile?.name
                  ? `${profile.name} · Online Appointments`
                  : 'ClinicFlow · Independent Clinic Suite'}
              </p>
              <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12]">
                {profile?.name
                  ? `Welcome to ${profile.name}.`
                  : 'Calm, reliable appointment booking for your clinic.'}
              </h1>
              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl">
                {profile?.tagline ||
                  profile?.about ||
                  'Built for independent clinics across India with one to five doctors. Patients book visits online while owners, doctors, and front-desk staff coordinate from role-specific workspaces.'}
              </p>
              <div className="flex flex-wrap items-center gap-4 pt-2">
                <Button
                  size="lg"
                  rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  onClick={() => navigate('/book')}
                >
                  Book Appointment
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => navigate('/login')}
                >
                  Sign In
                </Button>
              </div>
            </div>

            <div className="lg:col-span-5">
              <Card padding="lg" className="bg-[#FAFAF9]">
                <h2 className="text-sm font-semibold text-slate-900 mb-5">
                  Workspaces included in this deployment
                </h2>
                <ul className="divide-y divide-[#E2E8F0]">
                  <li className="py-3.5 first:pt-0 flex items-start gap-3">
                    <CalendarClock
                      className="h-5 w-5 text-[#0F766E] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        Public Clinic Website
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Doctors, services, gallery, contact details, and online booking.
                      </p>
                    </div>
                  </li>
                  <li className="py-3.5 flex items-start gap-3">
                    <Users
                      className="h-5 w-5 text-[#0F766E] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        Patient Portal
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Upcoming visits, booking history, and contact profile management.
                      </p>
                    </div>
                  </li>
                  <li className="py-3.5 flex items-start gap-3">
                    <ShieldCheck
                      className="h-5 w-5 text-[#0F766E] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        Owner &amp; Doctor Dashboard
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Schedules, appointments, staff access, services, and clinic settings.
                      </p>
                    </div>
                  </li>
                  <li className="py-3.5 last:pb-0 flex items-start gap-3">
                    <Stethoscope
                      className="h-5 w-5 text-[#0F766E] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="text-sm font-medium text-slate-900">
                        Nurse &amp; Helper Desk
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Focused daily queue for check-ins, walk-ins, and arrival status.
                      </p>
                    </div>
                  </li>
                </ul>
              </Card>
            </div>
          </div>
        </div>
      </section>

      {/* Setup Steps (shown when clinic has no published CMS content yet) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="max-w-2xl mb-10">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            How this clinic site goes live
          </h2>
          <p className="mt-2 text-sm sm:text-base text-slate-600">
            This deployment starts completely clean with no placeholder doctors,
            services, or patient records.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {SETUP_STEPS.map((step) => (
            <Card key={step.number} padding="md" className="h-full">
              <span className="text-xs font-semibold text-[#0F766E] tabular-nums">
                {step.number}.
              </span>
              <h3 className="mt-3 text-base font-semibold text-slate-900">
                {step.title}
              </h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                {step.description}
              </p>
            </Card>
          ))}
        </div>
      </section>

      {/* Doctors Preview */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-14">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Doctors
          </h2>
          <Button variant="outline" size="sm" onClick={() => navigate('/doctors')}>
            View All Doctors
          </Button>
        </div>
        {doctors.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {doctors.slice(0, 3).map((doctor) => (
              <DoctorCard key={doctor.doctorId} doctor={doctor} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Stethoscope className="h-6 w-6" />}
            title="No doctors published yet"
            description="Doctor profiles, qualifications, and consultation schedules will appear here once added by the clinic owner."
            action={{
              label: 'Visit Doctors Page',
              variant: 'outline',
              onClick: () => navigate('/doctors'),
            }}
          />
        )}
      </section>

      {/* Services Preview */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-14">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
            Services
          </h2>
          <Button variant="outline" size="sm" onClick={() => navigate('/services')}>
            View All Services
          </Button>
        </div>
        {services.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {services.slice(0, 6).map((service) => (
              <ServiceCard key={service.serviceId} service={service} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<BriefcaseMedical className="h-6 w-6" />}
            title="No services listed yet"
            description="Consultation types, durations, and in-clinic fees will appear here after the clinic completes setup."
            action={{
              label: 'Visit Services Page',
              variant: 'outline',
              onClick: () => navigate('/services'),
            }}
          />
        )}
      </section>

      {/* Contact & WhatsApp Quick Action CTA */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-20">
        <div className="rounded-2xl bg-white border border-[#E2E8F0] p-8 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-2xl">
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
              Need help before booking?
            </h2>
            <p className="text-sm sm:text-base text-slate-600">
              {profile?.phone || whatsAppUrl
                ? 'Reach the clinic reception directly or send an inquiry online.'
                : 'Once the clinic owner adds contact details and WhatsApp number in Admin Settings, quick contact buttons will appear here.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Button onClick={() => navigate('/book')}>Book Appointment</Button>
            <Button variant="outline" onClick={() => navigate('/contact')}>
              Contact Page
            </Button>
            {profile?.phone && (
              <a
                href={`tel:${profile.phone.replace(/[^\d+]/g, '')}`}
                className="inline-flex items-center justify-center h-10 px-4 rounded-lg bg-white border border-[#E2E8F0] text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors gap-2 whitespace-nowrap"
              >
                <Phone className="h-4 w-4 text-[#0F766E]" aria-hidden="true" />
                <span className="tabular-nums">{profile.phone}</span>
              </a>
            )}
            {whatsAppUrl && (
              <a
                href={whatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center h-10 px-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-medium hover:bg-emerald-100 transition-colors gap-2 whitespace-nowrap"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                <span>WhatsApp</span>
              </a>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
