import { describe, it, expect, vi } from 'vitest';

vi.mock('mmdb-lib', () => ({
    Reader: class {
        get(ip) {
            return { country: { iso_code: { '8.8.4.4': 'HK', '1.1.1.1': 'JP', '9.9.9.9': 'KR' }[ip] } };
        }
    }
}));

import { lookupNodeCountries } from '../src/utils/geoCountry.js';
import { createNodeNameAliases } from '../src/utils/nodeNames.js';

describe('local region lookup for node labels', () => {
    it('downloads only a public database, resolves countries locally, and uses DNS for domain endpoints', async () => {
        const fetch = vi.fn(async url => {
            const address = new URL(String(url));
            if (address.hostname === 'testingcf.jsdelivr.net') return new Response(new Uint8Array([1, 2, 3]));
            if (address.hostname === 'cloudflare-dns.com') {
                return Response.json({ Answer: [{ type: 1, data: '9.9.9.9' }] });
            }
            throw new Error('Unexpected lookup URL');
        });
        vi.stubGlobal('fetch', fetch);
        try {
            const aliases = await createNodeNameAliases([
                { name: 'b6492c64-4311-4a1a-bdca-0d6e8212cfd1', type: 'vless', server: '8.8.4.4' },
                { name: 'e8f03d7657c36bd2ba0fbb3d097fa17b', type: 'vless', server: '1.1.1.1' },
                { name: '0d6e8212cfd1b6492c6443114a1abdca', type: 'hysteria2', server: 'test-node.vpn-example.net' },
                { name: 'Korea-very-long-random-1234567890', type: 'vless', server: '8.8.4.4' },
                { name: 'normal-name', type: 'vless', server: '192.0.2.1' }
            ]);
            expect([...aliases.values()]).toEqual(['香港-VLESS-01', '日本-VLESS-01', '韩国-Hy2-01', '韩国-VLESS-01']);
            expect(fetch).toHaveBeenCalledTimes(2);
            const calls = fetch.mock.calls.map(([url]) => new URL(String(url)));
            expect(calls[0].pathname).toContain('country.mmdb');
            expect(calls[0].search).toBe('');
            expect(calls[1].searchParams.get('name')).toBe('test-node.vpn-example.net');
            expect(calls.every(url => !url.href.includes('8.8.4.4') && !url.href.includes('1.1.1.1'))).toBe(true);

            const cached = await lookupNodeCountries(['8.8.4.4', '192.168.1.1', 'node.example.com']);
            expect(cached.get('8.8.4.4')).toBe('HK');
            expect(cached.has('192.168.1.1')).toBe(false);
            expect(cached.has('node.example.com')).toBe(false);
            expect(fetch).toHaveBeenCalledTimes(2);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});
