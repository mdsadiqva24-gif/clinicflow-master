export interface PublicClinicProfile {
  name: string;
  tagline?: string;
  about?: string;
  mission?: string;
  registrationNumber?: string;
  phone?: string;
  whatsappPhone?: string;
  email?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  pincode?: string;
  timezone: string;
  logoUrl?: string;
  mapEmbedUrl?: string;
  timingsSummary?: string;
}

export interface PublicThemeConfig {
  primaryColor?: string;
  primaryHoverColor?: string;
  fontFamily?: string;
}

export type PublicSectionType =
  | 'hero'
  | 'welcome'
  | 'about'
  | 'doctors_preview'
  | 'services_preview'
  | 'gallery'
  | 'contact_cta';

export interface PublicGalleryItem {
  url: string;
  caption?: string;
  order: number;
}

export interface PublicContentSection {
  id: string;
  type: PublicSectionType;
  title: string;
  subtitle?: string;
  body?: string;
  ctaLabel?: string;
  ctaHref?: string;
  imageUrl?: string;
  galleryItems?: PublicGalleryItem[];
  order: number;
}

export interface PublicDoctor {
  doctorId: string;
  name: string;
  photoUrl?: string;
  qualifications: string;
  specialization: string;
  experienceYears?: number;
  bio?: string;
}

export interface PublicService {
  serviceId: string;
  name: string;
  description?: string;
  imageUrl?: string;
  durationMinutes: number;
  feeDisplay?: string;
}

export interface PublicSiteResponse {
  profile: PublicClinicProfile | null;
  sections: PublicContentSection[];
  theme: PublicThemeConfig | null;
}

export interface PublicDoctorsResponse {
  doctors: PublicDoctor[];
}

export interface PublicServicesResponse {
  services: PublicService[];
}
