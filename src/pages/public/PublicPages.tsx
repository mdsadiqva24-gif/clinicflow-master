import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BriefcaseMedical,
  Building2,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Image as ImageIcon,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  Stethoscope,
} from 'lucide-react';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Select,
  Skeleton,
  Textarea,
} from '../../components/ui';
import { usePublicClinic } from '../../hooks/usePublicClinic';
import { DoctorCard } from '../../components/public/DoctorCard';
import { ServiceCard } from '../../components/public/ServiceCard';
import { GalleryLightbox } from '../../components/public/GalleryLightbox';
import type { PublicGalleryItem } from '../../types/public';
import {
  buildWhatsAppUrl,
  sanitizeImageUrl,
  sanitizeMapEmbedUrl,
} from '../../utils/safeUrl';
import {
  contactInquirySchema,
  extractFieldErrors,
} from '../../utils/validation';
import type { ContactInquiryValues } from '../../utils/validation';

function PublicPageHeader({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="border-b border-[#E2E8F0] bg-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          {title}
        </h1>
        <p className="mt-2 text-base text-slate-600 max-w-2xl">{description}</p>
      </div>
    </div>
  );
}

function GridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
      {Array.from({ length: count }).map((_, idx) => (
        <Card key={idx} padding="md" className="space-y-4">
          <Skeleton className="h-40 w-full" rounded="lg" />
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-9 w-full" rounded="lg" />
        </Card>
      ))}
    </div>
  );
}

export function AboutPage() {
  const navigate = useNavigate();
  const { profile, sections, loading } = usePublicClinic();
  const aboutSections = useMemo(
    () => sections.filter((s) => s.type === 'about' || s.type === 'welcome'),
    [sections]
  );

  const hasContent = Boolean(
    profile?.about || profile?.mission || profile?.registrationNumber || aboutSections.length > 0
  );

  return (
    <div>
      <PublicPageHeader
        title={profile?.name ? `About ${profile.name}` : 'About the Clinic'}
        description="Learn about the clinic's care philosophy, registration details, and operating background."
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {loading && !hasContent ? (
          <Card padding="lg" className="space-y-4">
            <Skeleton className="h-6 w-64" />
            <Skeleton className="h-4 w-full max-w-2xl" />
            <Skeleton className="h-4 w-full max-w-xl" />
          </Card>
        ) : hasContent ? (
          <div className="space-y-8 max-w-4xl">
            {profile?.about && (
              <Card padding="lg" className="space-y-3">
                <h2 className="text-xl font-semibold text-slate-900">Overview</h2>
                <p className="text-base text-slate-600 leading-relaxed whitespace-pre-line">
                  {profile.about}
                </p>
              </Card>
            )}

            {profile?.mission && (
              <Card padding="lg" className="space-y-3">
                <h2 className="text-xl font-semibold text-slate-900">Our Mission</h2>
                <p className="text-base text-slate-600 leading-relaxed whitespace-pre-line">
                  {profile.mission}
                </p>
              </Card>
            )}

            {aboutSections.map((section) => (
              <Card key={section.id} padding="lg" className="space-y-3">
                <h2 className="text-xl font-semibold text-slate-900">
                  {section.title}
                </h2>
                {section.body && (
                  <p className="text-base text-slate-600 leading-relaxed whitespace-pre-line">
                    {section.body}
                  </p>
                )}
              </Card>
            ))}

            {profile?.registrationNumber && (
              <p className="text-sm text-slate-500">
                Clinic Registration: <span className="font-medium text-slate-700">{profile.registrationNumber}</span>
              </p>
            )}
          </div>
        ) : (
          <EmptyState
            icon={<Building2 className="h-6 w-6" />}
            title="Clinic profile has not been published yet"
            description="Once the clinic owner updates the clinic name, address, overview, and registration information in Admin Settings, those details will appear here."
            action={{
              label: 'Owner Sign In',
              onClick: () => navigate('/login'),
            }}
            secondaryAction={{
              label: 'Back to Home',
              variant: 'outline',
              onClick: () => navigate('/'),
            }}
          />
        )}
      </div>
    </div>
  );
}

export function DoctorsPage() {
  const navigate = useNavigate();
  const { doctors, loading } = usePublicClinic();

  return (
    <div>
      <PublicPageHeader
        title="Doctors"
        description="Browse practising doctors, specialities, and weekly consultation availability."
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {loading && doctors.length === 0 ? (
          <GridSkeleton count={3} />
        ) : doctors.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {doctors.map((doctor) => (
              <DoctorCard key={doctor.doctorId} doctor={doctor} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Stethoscope className="h-6 w-6" />}
            title="No doctors added yet"
            description="This directory will list each doctor's qualifications, consultation timings, and booking link once configured in the Admin Dashboard."
            action={{
              label: 'Contact Clinic',
              variant: 'outline',
              onClick: () => navigate('/contact'),
            }}
          />
        )}
      </div>
    </div>
  );
}

export function ServicesPage() {
  const navigate = useNavigate();
  const { services, loading } = usePublicClinic();

  return (
    <div>
      <PublicPageHeader
        title="Services"
        description="Review available outpatient consultations, durations, and in-clinic procedures."
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {loading && services.length === 0 ? (
          <GridSkeleton count={3} />
        ) : services.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {services.map((service) => (
              <ServiceCard key={service.serviceId} service={service} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<BriefcaseMedical className="h-6 w-6" />}
            title="No services published yet"
            description="Consultation services and durations will appear here as soon as the clinic adds them under Admin → Services."
            action={{
              label: 'Book Appointment',
              variant: 'outline',
              onClick: () => navigate('/book'),
            }}
          />
        )}
      </div>
    </div>
  );
}

export function GalleryPage() {
  const navigate = useNavigate();
  const { sections, loading } = usePublicClinic();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const galleryItems = useMemo<PublicGalleryItem[]>(() => {
    const collected: PublicGalleryItem[] = [];
    for (const section of sections) {
      if (section.type === 'gallery' && Array.isArray(section.galleryItems)) {
        for (const item of section.galleryItems) {
          if (sanitizeImageUrl(item.url)) {
            collected.push(item);
          }
        }
      }
    }
    return collected.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [sections]);

  return (
    <div>
      <PublicPageHeader
        title="Clinic Gallery"
        description="Photographs of reception, waiting areas, and consultation rooms."
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        {loading && galleryItems.length === 0 ? (
          <GridSkeleton count={3} />
        ) : galleryItems.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {galleryItems.map((item, idx) => {
              const safeUrl = sanitizeImageUrl(item.url)!;
              return (
                <button
                  key={`${safeUrl}-${idx}`}
                  type="button"
                  onClick={() => setActiveIndex(idx)}
                  className="group text-left rounded-xl overflow-hidden bg-white border border-[#E2E8F0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E] cursor-pointer"
                >
                  <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden">
                    <img
                      src={safeUrl}
                      alt={item.caption || `Clinic photo ${idx + 1}`}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  </div>
                  {item.caption && (
                    <div className="px-4 py-3 text-sm text-slate-700">
                      {item.caption}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<ImageIcon className="h-6 w-6" />}
            title="No clinic photos added yet"
            description="Real clinic photographs uploaded by the owner will appear in this gallery. No stock or placeholder images are shown."
            action={{
              label: 'Back to Home',
              variant: 'outline',
              onClick: () => navigate('/'),
            }}
          />
        )}
      </div>

      <GalleryLightbox
        items={galleryItems}
        activeIndex={activeIndex}
        onClose={() => setActiveIndex(null)}
        onChangeIndex={setActiveIndex}
      />
    </div>
  );
}

export function ContactPage() {
  const { profile } = usePublicClinic();
  const [values, setValues] = useState<ContactInquiryValues>({
    name: '',
    phone: '',
    email: '',
    topic: 'general',
    message: '',
  });
  const [errors, setErrors] = useState<
    Partial<Record<keyof ContactInquiryValues, string>>
  >({});
  const [submitted, setSubmitted] = useState(false);

  const addressLines = [
    profile?.addressLine1,
    profile?.addressLine2,
    [profile?.city, profile?.state, profile?.pincode].filter(Boolean).join(', '),
  ].filter((line): line is string => Boolean(line && line.trim().length > 0));

  const safeMapUrl = sanitizeMapEmbedUrl(profile?.mapEmbedUrl);
  const whatsAppUrl = buildWhatsAppUrl(
    profile?.whatsappPhone ?? profile?.phone,
    profile?.name ? `Hello ${profile.name}, I would like to enquire about an appointment.` : undefined
  );
  const hasContactInfo = Boolean(
    addressLines.length > 0 ||
      profile?.phone ||
      profile?.email ||
      profile?.timingsSummary ||
      safeMapUrl ||
      whatsAppUrl
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = contactInquirySchema.safeParse(values);
    if (!parsed.success) {
      setErrors(extractFieldErrors(parsed.error));
      setSubmitted(false);
      return;
    }

    setErrors({});
    setSubmitted(true);
  };

  return (
    <div>
      <PublicPageHeader
        title="Contact"
        description="Clinic address, phone numbers, consultation timings, and inquiry form."
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-24">
            {hasContactInfo ? (
              <Card padding="lg" className="space-y-5">
                <h2 className="text-lg font-semibold text-slate-900">
                  Clinic Details
                </h2>

                {addressLines.length > 0 && (
                  <div className="flex items-start gap-3">
                    <MapPin
                      className="h-5 w-5 text-[#0F766E] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="text-sm text-slate-700 leading-relaxed">
                      {addressLines.map((line, i) => (
                        <p key={i}>{line}</p>
                      ))}
                    </div>
                  </div>
                )}

                {profile?.phone && (
                  <div className="flex items-center gap-3">
                    <Phone
                      className="h-5 w-5 text-[#0F766E] shrink-0"
                      aria-hidden="true"
                    />
                    <a
                      href={`tel:${profile.phone.replace(/[^\d+]/g, '')}`}
                      className="text-sm font-medium text-slate-800 hover:text-[#0F766E] tabular-nums"
                    >
                      {profile.phone}
                    </a>
                  </div>
                )}

                {profile?.email && (
                  <div className="flex items-center gap-3">
                    <Mail
                      className="h-5 w-5 text-[#0F766E] shrink-0"
                      aria-hidden="true"
                    />
                    <a
                      href={`mailto:${profile.email}`}
                      className="text-sm font-medium text-slate-800 hover:text-[#0F766E]"
                    >
                      {profile.email}
                    </a>
                  </div>
                )}

                {profile?.timingsSummary && (
                  <div className="flex items-start gap-3">
                    <Clock
                      className="h-5 w-5 text-[#0F766E] shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                      {profile.timingsSummary}
                    </p>
                  </div>
                )}

                {whatsAppUrl && (
                  <div className="pt-2">
                    <a
                      href={whatsAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-full items-center justify-center h-10 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 transition-colors gap-2"
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" />
                      <span>Chat on WhatsApp</span>
                    </a>
                  </div>
                )}
              </Card>
            ) : (
              <EmptyState
                icon={<MapPin className="h-6 w-6" />}
                title="Clinic contact details not configured"
                description="Address, directions, reception phone number, WhatsApp button, and opening hours will display here once configured in Admin Settings."
              />
            )}

            {safeMapUrl && (
              <Card padding="none" className="overflow-hidden">
                <iframe
                  title="Clinic location map"
                  src={safeMapUrl}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  sandbox="allow-scripts allow-same-origin"
                  className="w-full h-64 border-0"
                />
              </Card>
            )}
          </div>

          <div className="lg:col-span-7">
            <Card padding="lg">
              <h2 className="text-lg font-semibold text-slate-900">
                Send an inquiry
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Form validation is active now. Message delivery connects to the clinic
                inbox in a later phase.
              </p>

              {submitted ? (
                <div
                  role="status"
                  className="mt-6 rounded-xl border border-teal-200 bg-teal-50 p-5 flex items-start gap-3"
                >
                  <CheckCircle2
                    className="h-5 w-5 text-[#0F766E] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-teal-950">
                        Inquiry details validated
                      </p>
                      <p className="text-sm text-teal-900 mt-1">
                        Thank you, {values.name}. Your message passed validation and is
                        ready for backend delivery.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSubmitted(false);
                        setValues({
                          name: '',
                          phone: '',
                          email: '',
                          topic: 'general',
                          message: '',
                        });
                      }}
                    >
                      Clear Form
                    </Button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleSubmit}
                  noValidate
                  className="mt-6 space-y-5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                      label="Full Name"
                      name="name"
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
                      inputMode="numeric"
                      required
                      placeholder="10-digit Indian mobile"
                      value={values.phone}
                      error={errors.phone}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, phone: e.target.value }))
                      }
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Input
                      label="Email Address"
                      name="email"
                      type="email"
                      placeholder="Optional"
                      value={values.email}
                      error={errors.email}
                      onChange={(e) =>
                        setValues((prev) => ({ ...prev, email: e.target.value }))
                      }
                    />
                    <Select
                      label="Topic"
                      name="topic"
                      required
                      value={values.topic}
                      error={errors.topic}
                      onChange={(e) =>
                        setValues((prev) => ({
                          ...prev,
                          topic: e.target.value as ContactInquiryValues['topic'],
                        }))
                      }
                      options={[
                        { value: 'general', label: 'General Question' },
                        { value: 'appointments', label: 'Appointments' },
                        { value: 'clinic_hours', label: 'Clinic Hours' },
                        { value: 'other', label: 'Other' },
                      ]}
                    />
                  </div>

                  <Textarea
                    label="Message"
                    name="message"
                    required
                    placeholder="How can the clinic help you?"
                    value={values.message}
                    error={errors.message}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, message: e.target.value }))
                    }
                  />

                  <div className="flex justify-end">
                    <Button type="submit">Validate &amp; Preview Message</Button>
                  </div>
                </form>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}

export function BookPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { doctors, services } = usePublicClinic();

  const preselectedDoctorId = searchParams.get('doctorId');
  const preselectedServiceId = searchParams.get('serviceId');

  const selectedDoctor = preselectedDoctorId
    ? doctors.find((d) => d.doctorId === preselectedDoctorId)
    : undefined;
  const selectedService = preselectedServiceId
    ? services.find((s) => s.serviceId === preselectedServiceId)
    : undefined;

  return (
    <div>
      <PublicPageHeader
        title="Book Appointment"
        description="Choose a doctor, service, and available date slot to request an in-clinic visit."
      />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-6">
        {(selectedDoctor || selectedService) && (
          <Card padding="sm" className="max-w-2xl mx-auto bg-teal-50/60 border-teal-200">
            <p className="text-sm text-teal-950">
              Selection noted:{' '}
              {[
                selectedDoctor?.name,
                selectedService?.name,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </Card>
        )}

        <EmptyState
          icon={<CalendarPlus className="h-6 w-6" />}
          title="Online booking opens after clinic setup"
          description="No consultation slots have been published yet. Once the clinic owner configures doctor schedules and enables slot booking in Phase 4, patients will be able to confirm slots directly here."
          action={{
            label: 'Patient Registration',
            onClick: () => navigate('/register'),
          }}
          secondaryAction={{
            label: 'Contact Clinic',
            variant: 'outline',
            onClick: () => navigate('/contact'),
          }}
        />
      </div>
    </div>
  );
}
