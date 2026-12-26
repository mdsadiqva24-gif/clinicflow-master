import { useNavigate } from 'react-router-dom';
import { FileQuestion } from 'lucide-react';
import { EmptyState } from '../components/ui';

export function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FAFAF9] px-4 py-16">
      <div className="w-full max-w-lg">
        <EmptyState
          icon={<FileQuestion className="h-6 w-6" />}
          title="Page not found"
          description="The page you requested does not exist or may have moved."
          action={{
            label: 'Return Home',
            onClick: () => navigate('/'),
          }}
        />
      </div>
    </div>
  );
}
