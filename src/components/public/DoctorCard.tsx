import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Stethoscope } from 'lucide-react';
import type { PublicDoctor } from '../../types/public';
import { sanitizeImageUrl } from '../../utils/safeUrl';
import { Button, Card } from '../ui';

export function DoctorCard({ doctor }: { doctor: PublicDoctor }) {
  const navigate = useNavigate();
  const [imageFailed, setImageFailed] = useState(false);
  const safePhoto = !imageFailed ? sanitizeImageUrl(doctor.photoUrl) : null;

  return (
    <Card padding="none" className="overflow-hidden flex flex-col h-full">
      <div className="aspect-[4/3] w-full bg-slate-100 relative overflow-hidden">
        {safePhoto ? (
          <img
            src={safePhoto}
            alt={doctor.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <div className="h-full w-full flex items-center justify-center bg-gradient-to-br from-teal-50 to-slate-100 text-[#0F766E]">
            <Stethoscope className="h-10 w-10 opacity-70" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="p-5 flex flex-col flex-1">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900 tracking-tight">
            {doctor.name}
          </h3>
          <p className="text-sm font-medium text-[#0F766E]">
            {doctor.specialization}
          </p>
          <p className="text-xs text-slate-500">
            {[
              doctor.qualifications,
              typeof doctor.experienceYears === 'number' && doctor.experienceYears > 0
                ? `${doctor.experienceYears} yrs experience`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        {doctor.bio && (
          <p className="mt-3 text-sm text-slate-600 leading-relaxed line-clamp-3">
            {doctor.bio}
          </p>
        )}

        <div className="mt-auto pt-5">
          <Button
            size="sm"
            fullWidth
            onClick={() =>
              navigate(`/book?doctorId=${encodeURIComponent(doctor.doctorId)}`)
            }
          >
            Book with Doctor
          </Button>
        </div>
      </div>
    </Card>
  );
}
