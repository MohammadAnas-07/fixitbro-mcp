import { describe, expect, it } from 'vitest';
import { findGenericSecrets, findKeys, isPlaceholder } from './secretPatterns.js';
import { fakeHex, fakeJwt, fakeStripeSecret } from './testing.js';

const rules = (text: string) => findKeys(text).map((m) => [m.rule, m.cls]);

describe('secret patterns', () => {
  it('classifies Stripe secret vs publishable keys', () => {
    expect(rules(`k = "${fakeStripeSecret()}"`)).toEqual([['stripe_secret', 'secret']]);
    expect(rules(['pk', 'live', fakeHex('pk', 24)].join('_'))).toEqual([
      ['stripe_publishable', 'public'],
    ]);
  });

  it('tells a Supabase service_role JWT from an anon one and a user JWT', () => {
    expect(rules(fakeJwt('service_role'))).toEqual([['supabase_service_role', 'secret']]);
    expect(rules(fakeJwt('anon'))).toEqual([['supabase_anon', 'public']]);
    expect(rules(fakeJwt('authenticated'))).toEqual([['jwt', 'token']]);
  });

  it('detects AWS, GitHub, GitLab, OpenAI/Anthropic-style and private keys', () => {
    const upper = fakeHex('aws', 16).toUpperCase();
    const samples = [
      `AKIA${upper}`,
      `ghp_${fakeHex('gh', 36)}`,
      `glpat-${fakeHex('gl', 20)}`,
      `sk-proj-${fakeHex('oa', 32)}`,
      `sk-ant-${fakeHex('an', 32)}`,
      ['-----BEGIN', 'PRIVATE KEY-----', fakeHex('pem', 60), '-----END PRIVATE KEY-----'].join(' '),
    ];
    expect(samples.map((s) => findKeys(s)[0]?.rule)).toEqual([
      'aws_access_key',
      'github_token',
      'gitlab_token',
      'openai_key',
      'anthropic_key',
      'private_key',
    ]);
  });

  it('ignores placeholders and fake values', () => {
    expect(findKeys('sk_live_FAKE_API_KEY_EXAMPLE_123456789')).toEqual([]);
    expect(isPlaceholder('your-api-key-here')).toBe(true);
    expect(findGenericSecrets('apiKey = "FAKE_API_KEY_EXAMPLE_123456"')).toEqual([]);
  });

  it('flags random values next to secret-like names, not public or low-entropy ones', () => {
    const value = `${fakeHex('gen', 20)}Q7`;
    expect(findGenericSecrets(`clientSecret: "${value}"`)).toHaveLength(1);
    expect(findGenericSecrets(`NEXT_PUBLIC_API_KEY="${value}"`)).toEqual([]);
    expect(findGenericSecrets('passwordLabel = "enter-your-password-here"')).toEqual([]);
  });
});
