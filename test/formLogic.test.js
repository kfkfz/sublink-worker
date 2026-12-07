import { describe, it, expect, vi } from 'vitest';
import { formLogicFn } from '../src/components/formLogic.js';

describe('formLogic toString fix', () => {
  it('includes parseSurgeConfigInput definition in toString output', () => {
    const fnString = formLogicFn.toString();

    // Verify the function references parseSurgeConfigInput
    expect(fnString).toContain('parseSurgeConfigInput');

    // Verify the arrow function definitions ARE included
    expect(fnString).toMatch(/(?:const|var|let)\s+parseSurgeConfigInput\s*=/);
    expect(fnString).toMatch(/(?:const|var|let)\s+parseSurgeValue\s*=/);
    expect(fnString).toMatch(/(?:const|var|let)\s+convertSurgeIniToJson\s*=/);
  });

  it('does not contain __name calls that break in browser runtime', () => {
    const fnString = formLogicFn.toString();
    // Ensure no function declarations that esbuild would inject __name() for
    expect(fnString).not.toMatch(/^\s*function\s+parseSurgeValue\b/m);
    expect(fnString).not.toMatch(/^\s*function\s+convertSurgeIniToJson\b/m);
    expect(fnString).not.toMatch(/^\s*function\s+parseSurgeConfigInput\b/m);
  });

  it('formData() returns a valid Alpine data object', () => {
    // Simulate browser global environment using Function constructor
    const fakeWindow = { APP_TRANSLATIONS: {}, PREDEFINED_RULE_SETS: {} };
    const fn = new Function('window', '(' + formLogicFn.toString() + ')(); return window;');
    const result = fn(fakeWindow);
    const data = result.formData();
    expect(typeof data.submitForm).toBe('function');
    expect(typeof data.toggleAccordion).toBe('function');
    expect(data.showAdvanced).toBe(false);
  });
});

describe('automatic subscription short links', () => {
  const createForm = (fetch) => {
    const fakeWindow = {
      location: { origin: 'https://example.com', search: '' },
      APP_TRANSLATIONS: { shortenFailed: 'Short links failed' }
    };
    const alert = vi.fn();
    const fakeDocument = { querySelector: () => null };
    const fn = new Function('window', 'document', 'setTimeout', 'fetch', 'alert', '(' + formLogicFn.toString() + ')()');
    fn(fakeWindow, fakeDocument, () => {}, fetch, alert);
    return { data: fakeWindow.formData(), alert };
  };

  it('generates a shared custom code automatically and toggles views without another write', async () => {
    const fetch = vi.fn(async () => new Response('custom-123'));
    const { data, alert } = createForm(fetch);
    data.input = 'trojan://test@example.com:443?security=tls#Example';
    data.customShortCode = 'custom-123';
    await data.submitForm();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ url: data.generatedLinks.xray, shortCode: 'custom-123' });
    expect(data.activeShortLinks).toEqual({
      xray: 'https://example.com/x/custom-123',
      singbox: 'https://example.com/b/custom-123',
      clash: 'https://example.com/c/custom-123',
      surge: 'https://example.com/s/custom-123'
    });
    data.showFullLinks = true;
    expect(data.activeShortLinks).toBeNull();
    data.showFullLinks = false;
    expect(data.activeShortLinks.clash).toBe('https://example.com/c/custom-123');
    await data.shortenLinks();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(data.loading).toBe(false);
    expect(alert).not.toHaveBeenCalled();
  });

  it('keeps full links usable and allows retry when shortening fails', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('KV unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response('retry-code'));
    const { data, alert } = createForm(fetch);
    data.input = 'trojan://test@example.com:443?security=tls#Example';
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await data.submitForm();
      expect(data.generatedLinks.clash).toContain('/clash?');
      expect(data.shortenedLinks).toBeNull();
      expect(data.activeShortLinks).toBeNull();
      expect(data.loading).toBe(false);
      expect(data.shortening).toBe(false);
      expect(alert).toHaveBeenCalledWith('Short links failed');
      await data.shortenLinks();
      expect(data.activeShortLinks.clash).toBe('https://example.com/c/retry-code');
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      error.mockRestore();
    }
  });
});
