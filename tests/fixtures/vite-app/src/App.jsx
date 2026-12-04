import { useEffect, useState } from 'react';

// Planted bug: a secret in a VITE_ variable is inlined into the browser bundle. The test writes
// .env.local with a fake, runtime-derived value; nothing real is committed.
const PAYMENTS_KEY = import.meta.env.VITE_PAYMENTS_SECRET ?? '';

function greet(user) {
  // Planted bug: TypeError when the profile is missing.
  return `Hi ${user.name}`;
}

export function App() {
  const [greeting, setGreeting] = useState('Loading');

  useEffect(() => {
    // Planted bug: the profile API answers 500.
    fetch('/api/profile')
      .then((res) => (res.ok ? res.json() : undefined))
      .then((profile) => {
        setGreeting(greet(profile));
      });
  }, []);

  return (
    <main>
      <h1>{greeting}</h1>
      {/* Planted bug: image without alt text. */}
      <img src="/logo.svg" width="64" height="64" />
      <p>Payments ready: {PAYMENTS_KEY.length > 0 ? 'yes' : 'no'}</p>
    </main>
  );
}
