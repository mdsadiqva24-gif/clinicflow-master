import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BriefcaseMedical,
  Image as ImageIcon,
  MessageCircle,
  Phone,
  Stethoscope,
} from 'lucide-react';
import type {
  PublicClinicProfile,
  PublicContentSection,
  PublicDoctor,
  PublicGalleryItem,
  PublicService,
} from '../../types/public';
import {
  buildWhatsAppUrl,
  isExternalHref,
  sanitizeCtaHref,
  sanitizeImageUrl,
} from '../../utils/safeUrl';
import { Button, EmptyState } from '../ui';
import { DoctorCard } from './DoctorCard';
import { ServiceCard } from './ServiceCard';

export interface SectionRendererProps {
  sections: PublicContentSection[];
  profile: PublicClinicProfile | null;
  doctors: PublicDoctor[];
  services: PublicService[];
  onOpenGalleryItem?: (items: PublicGalleryItem[], index: number) => void;
}

function SafeActionButton({
  label,
  href,
  variant = 'primary',
}: {
  label: string;
  href: string;
  variant?: 'primary' | 'outline';
}) {
  const navigate = useNavigate();
  const safeHref = sanitizeCtaHref(href);
  if (!safeHref) return null;

  if (isExternalHref(safeHref)) {
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className={
          variant === 'primary'
            ? 'inline-flex items-center justify-center h-11 px-5 rounded-xl bg-[#0F766E] text-white text-sm font-medium hover:bg-[#0D9488] transition-colors whitespace-nowrap gap-2'
            : 'inline-flex items-center justify-center h-11 px-5 rounded-xl bg-white border border-[#E2E8F0] text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors whitespace-nowrap gap-2'
        }
      >
        <span>{label}</span>
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </a>
    );
  }

  return (
    <Button
      size="lg"
      variant={variant}
      rightIcon={
        variant === 'primary' ? (
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        ) : undefined
      }
      onClick={() => navigate(safeHref)}
    >
      {label}
    </Button>
  );
}

/**
 * Renders structured websiteContent sections using pure React JSX.
 * Never injects raw HTML or dangerouslySetInnerHTML.
 */
export function SectionRenderer({
  sections,
  profile,
  doctors,
  services,
  onOpenGalleryItem,
}: SectionRendererProps) {
  const navigate = useNavigate();
  const whatsAppUrl = buildWhatsAppUrl(
    profile?.whatsappPhone ?? profile?.phone,
    profile?.name ? `Hello ${profile.name}, I have a question about appointments.` : undefined
  );

  return (
    <div>
      {sections.map((section) => {
        const safeImage = sanitizeImageUrl(section.imageUrl);
        const paragraphs = section.body
          ? section.body
              .split(/\n{2,}/)
              .map((p) => p.trim())
              .filter(Boolean)
          : [];

        switch (section.type) {
          case 'hero':
            return (
              <section
                key={section.id}
                className="border-b border-[#E2E8F0] bg-white"
              >
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
                    <div
                      className={
                        safeImage ? 'lg:col-span-6 space-y-6' : 'lg:col-span-8 space-y-6'
                      }
                    >
                      {section.subtitle && (
                        <p className="text-sm font-medium text-[#0F766E]">
                          {section.subtitle}
                        </p>
                      )}
                      <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.12]">
                        {section.title}
                      </h1>
                      {paragraphs.map((text, idx) => (
                        <p
                          key={idx}
                          className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-2xl"
                        >
                          {text}
                        </p>
                      ))}
                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        <SafeActionButton
                          label={section.ctaLabel || 'Book Appointment'}
                          href={section.ctaHref || '/book'}
                        />
                        <Button
                          size="lg"
                          variant="outline"
                          onClick={() => navigate('/contact')}
                        >
                          Contact Clinic
                        </Button>
                      </div>
                    </div>

                    {safeImage && (
                      <div className="lg:col-span-6">
                        <div className="aspect-[16/10] w-full rounded-2xl overflow-hidden border border-[#E2E8F0] bg-slate-100">
                          <img
                            src={safeImage}
                            alt={section.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </section>
            );

          case 'welcome':
          case 'about':
            return (
              <section
                key={section.id}
                className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16"
              >
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
                  <div className={safeImage ? 'lg:col-span-7 space-y-4' : 'lg:col-span-8 space-y-4'}>
                    {section.subtitle && (
                      <p className="text-sm font-medium text-[#0F766E]">
                        {section.subtitle}
                      </p>
                    )}
                    <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
                      {section.title}
                    </h2>
                    {paragraphs.map((text, idx) => (
                      <p
                        key={idx}
                        className="text-base text-slate-600 leading-relaxed max-w-2xl"
                      >
                        {text}
                      </p>
                    ))}
                    {section.ctaLabel && section.ctaHref && (
                      <div className="pt-2">
                        <SafeActionButton
                          label={section.ctaLabel}
                          href={section.ctaHref}
                          variant="outline"
                        />
                      </div>
                    )}
                  </div>
                  {safeImage && (
                    <div className="lg:col-span-5">
                      <div className="aspect-[4/3] w-full rounded-xl overflow-hidden border border-[#E2E8F0] bg-slate-100">
                        <img
                          src={safeImage}
                          alt={section.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </section>
            );

          case 'doctors_preview':
            return (
              <section
                key={section.id}
                className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14"
              >
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
                      {section.title}
                    </h2>
                    {section.subtitle && (
                      <p className="mt-1 text-sm text-slate-600">{section.subtitle}</p>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate('/doctors')}
                  >
                    View All Doctors
                  </Button>
                </div>

                {doctors.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {doctors.slice(0, 3).map((doc) => (
                      <DoctorCard key={doc.doctorId} doctor={doc} />
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon={<Stethoscope className="h-6 w-6" />}
                    title="No doctors published yet"
                    description="Active doctor profiles will appear here once added in the Admin Dashboard."
                  />
                )}
              </section>
            );

          case 'services_preview':
            return (
              <section
                key={section.id}
                className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14"
              >
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
                      {section.title}
                    </h2>
                    {section.subtitle && (
                      <p className="mt-1 text-sm text-slate-600">{section.subtitle}</p>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate('/services')}
                  >
                    View All Services
                  </Button>
                </div>

                {services.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {services.slice(0, 6).map((svc) => (
                      <ServiceCard key={svc.serviceId} service={svc} />
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon={<BriefcaseMedical className="h-6 w-6" />}
                    title="No services listed yet"
                    description="Consultation types and durations will appear here once configured by the clinic owner."
                  />
                )}
              </section>
            );

          case 'gallery': {
            const safeItems = (section.galleryItems ?? []).filter(
              (item) => sanitizeImageUrl(item.url) !== null
            );
            return (
              <section
                key={section.id}
                className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14"
              >
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
                      {section.title}
                    </h2>
                    {section.subtitle && (
                      <p className="mt-1 text-sm text-slate-600">{section.subtitle}</p>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => navigate('/gallery')}
                  >
                    Open Gallery
                  </Button>
                </div>

                {safeItems.length > 0 ? (
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    {safeItems.slice(0, 6).map((item, idx) => {
                      const src = sanitizeImageUrl(item.url)!;
                      return (
                        <button
                          key={`${item.url}-${idx}`}
                          type="button"
                          onClick={() => onOpenGalleryItem?.(safeItems, idx)}
                          className="group aspect-[4/3] w-full rounded-xl overflow-hidden border border-[#E2E8F0] bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E] cursor-pointer"
                        >
                          <img
                            src={src}
                            alt={item.caption || `Clinic photo ${idx + 1}`}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                          />
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <EmptyState
                    icon={<ImageIcon className="h-6 w-6" />}
                    title="No clinic photos added yet"
                    description="Uploaded clinic photographs will appear here once published."
                  />
                )}
              </section>
            );
          }

          case 'contact_cta':
            return (
              <section
                key={section.id}
                className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-20 pt-8"
              >
                <div className="rounded-2xl bg-white border border-[#E2E8F0] p-8 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="space-y-2 max-w-2xl">
                    <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
                      {section.title}
                    </h2>
                    {paragraphs.length > 0 ? (
                      paragraphs.map((text, idx) => (
                        <p key={idx} className="text-sm sm:text-base text-slate-600">
                          {text}
                        </p>
                      ))
                    ) : (
                      section.subtitle && (
                        <p className="text-sm sm:text-base text-slate-600">
                          {section.subtitle}
                        </p>
                      )
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <SafeActionButton
                      label={section.ctaLabel || 'Book Appointment'}
                      href={section.ctaHref || '/book'}
                    />
                    {profile?.phone && (
                      <a
                        href={`tel:${profile.phone.replace(/[^\d+]/g, '')}`}
                        className="inline-flex items-center justify-center h-11 px-4 rounded-xl bg-white border border-[#E2E8F0] text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors gap-2 whitespace-nowrap"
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
                        className="inline-flex items-center justify-center h-11 px-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-medium hover:bg-emerald-100 transition-colors gap-2 whitespace-nowrap"
                      >
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                  </div>
                </div>
              </section>
            );
        }
      })}
    </div>
  );
}
