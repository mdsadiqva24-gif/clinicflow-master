import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWhatsAppUrl,
  sanitizeCtaHref,
  sanitizeFontFamily,
  sanitizeHexColor,
  sanitizeImageUrl,
  sanitizeMapEmbedUrl,
} from './safeUrl';

test('sanitizeImageUrl allows HTTPS and single-slash relative paths while blocking dangerous schemes', () => {
  assert.equal(
    sanitizeImageUrl('https://cdn.clinic.example/photo.jpg'),
    'https://cdn.clinic.example/photo.jpg'
  );
  assert.equal(sanitizeImageUrl('/assets/logo.png'), '/assets/logo.png');
  assert.equal(sanitizeImageUrl('//evil.example/a.png'), null);
  assert.equal(sanitizeImageUrl('http://insecure.example/a.png'), null);
  assert.equal(sanitizeImageUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeImageUrl('data:image/svg+xml,<svg/>'), null);
  assert.equal(sanitizeImageUrl(''), null);
});

test('sanitizeCtaHref allows internal routes and HTTPS links only', () => {
  assert.equal(sanitizeCtaHref('/book?doctorId=d1'), '/book?doctorId=d1');
  assert.equal(sanitizeCtaHref('https://example.org/info'), 'https://example.org/info');
  assert.equal(sanitizeCtaHref('//attacker.example'), null);
  assert.equal(sanitizeCtaHref('javascript:void(0)'), null);
  assert.equal(sanitizeCtaHref('http://plain.example'), null);
});

test('sanitizeMapEmbedUrl allows only Google Maps & OpenStreetMap HTTPS embed URLs', () => {
  assert.equal(
    sanitizeMapEmbedUrl('https://www.google.com/maps/embed?pb=!1m18!1m12'),
    'https://www.google.com/maps/embed?pb=!1m18!1m12'
  );
  assert.equal(
    sanitizeMapEmbedUrl('https://maps.google.com/maps?q=Bengaluru&output=embed'),
    'https://maps.google.com/maps?q=Bengaluru&output=embed'
  );
  assert.equal(
    sanitizeMapEmbedUrl('https://www.openstreetmap.org/export/embed.html?bbox=77,12,78,13'),
    'https://www.openstreetmap.org/export/embed.html?bbox=77,12,78,13'
  );
  // Reject non-embed paths & untrusted domains
  assert.equal(sanitizeMapEmbedUrl('https://www.google.com/search?q=clinic'), null);
  assert.equal(sanitizeMapEmbedUrl('https://evil.example/maps/embed'), null);
  assert.equal(sanitizeMapEmbedUrl('http://www.google.com/maps/embed?pb=1'), null);
  assert.equal(sanitizeMapEmbedUrl('javascript:alert(1)'), null);
});

test('buildWhatsAppUrl normalizes Indian 10-digit mobiles and rejects invalid phones', () => {
  assert.equal(
    buildWhatsAppUrl('9876543210'),
    'https://wa.me/919876543210'
  );
  assert.equal(
    buildWhatsAppUrl('+91 98765-43210', 'Hello clinic'),
    'https://wa.me/919876543210?text=Hello%20clinic'
  );
  assert.equal(buildWhatsAppUrl('12345'), null);
  assert.equal(buildWhatsAppUrl('not-a-phone'), null);
  assert.equal(buildWhatsAppUrl(null), null);
});

test('sanitizeHexColor and sanitizeFontFamily enforce strict allowlists', () => {
  assert.equal(sanitizeHexColor('#0F766E'), '#0F766E');
  assert.equal(sanitizeHexColor('#fff'), null);
  assert.equal(sanitizeHexColor('red; background:url(x)'), null);

  assert.ok(sanitizeFontFamily('Inter')?.includes('Inter'));
  assert.ok(sanitizeFontFamily('DM Sans')?.includes('DM Sans'));
  assert.equal(sanitizeFontFamily('Comic Sans MS; } body {'), null);
});
