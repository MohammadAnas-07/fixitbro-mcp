import { StateBox } from '../components/States';
import { navigate } from '../hooks/useRoute';

export function NotFoundPage() {
  return (
    <StateBox icon="search" title="Page not found" page>
      <p>This page does not exist.</p>
      <p className="mt-3">
        <a
          className="link"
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
