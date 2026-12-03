// Planted client-side bugs for FixItBro tests.
const CORS_PORT = '__CORS_PORT__';

function showUser(user) {
  document.querySelector('h1').textContent = user.profile.name;
}

console.error('Login failed for api_key=FAKE_API_KEY_EXAMPLE_123456');

fetch('/api/data').then((res) => res.status);

fetch(`http://127.0.0.1:${CORS_PORT}/api/cors`).catch(() => 'blocked');

Promise.reject(new Error('Settings failed to load'));

showUser({});
