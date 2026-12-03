import { z } from 'zod';

// CSP has no 'unsafe-eval': stop zod probing `new Function` (logged as a CSP violation).
// Imported first in main.tsx so it runs before any schema is created.
z.config({ jitless: true });
