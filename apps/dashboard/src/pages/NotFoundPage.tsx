import { StateBox } from '../components/States';
import { navigate } from '../hooks/useRoute';

export function NotFoundPage() {
  return (
    <StateBox icon="search" title="Page not found" page>
      <p>This page does not exist.</p>
      <p className="mt-2">
        <a
          className="link inline-flex min-h-11 items-center"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
        >
          Back to Overview
        </a>
      </p>
    </StateBox>
  );
}
