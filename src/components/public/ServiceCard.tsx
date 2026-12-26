import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BriefcaseMedical, Clock } from 'lucide-react';
import type { PublicService } from '../../types/public';
import { sanitizeImageUrl } from '../../utils/safeUrl';
import { Button, Card } from '../ui';

export function ServiceCard({ service }: { service: PublicService }) {
  const navigate = useNavigate();
  const [imageFailed, setImageFailed] = useState(false);
  const safeImage = !imageFailed ? sanitizeImageUrl(service.imageUrl) : null;

  return (
    <Card padding="none" className="overflow-hidden flex flex-col h-full">
      {safeImage && (
        <div className="aspect-[16/9] w-full bg-slate-100 overflow-hidden">
          <img
            src={safeImage}
            alt={service.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        </div>
      )}

      <div className="p-5 flex flex-col flex-1">
        {!safeImage && (
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-[#0F766E] border border-teal-100">
            <BriefcaseMedical className="h-5 w-5" aria-hidden="true" />
          </div>
        )}

        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-semibold text-slate-900 tracking-tight">
            {service.name}
          </h3>
          {service.feeDisplay && (
            <span className="text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap shrink-0">
              {service.feeDisplay}
            </span>
          )}
        </div>

        <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-500 tabular-nums">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{service.durationMinutes} min consultation</span>
        </p>

        {service.description && (
          <p className="mt-3 text-sm text-slate-600 leading-relaxed flex-1">
            {service.description}
          </p>
        )}

        <div className="mt-auto pt-5">
          <Button
            size="sm"
            variant="outline"
            fullWidth
            onClick={() =>
              navigate(`/book?serviceId=${encodeURIComponent(service.serviceId)}`)
            }
          >
            Book Service
          </Button>
        </div>
      </div>
    </Card>
  );
}
