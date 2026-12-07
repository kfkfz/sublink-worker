import { Reader } from 'mmdb-lib';
import { Buffer } from 'node:buffer';
import { isIP } from 'node:net';

// Download the same public country database used by the Clash template.
// Lookups are local; node addresses are never sent to an IP geolocation API.
const COUNTRY_DB_URL = 'https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/country.mmdb';
const DAY = 86400000;
let reader;
let refreshAt = 0;

function normalizeHost(server) {
    return typeof server === 'string' ? server.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '') : '';
}

function isPublicIp(ip) {
    if (isIP(ip) === 4) {
        const [a, b, c] = ip.split('.').map(Number);
        return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
            (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && c === 2))) ||
            (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113));
    }
    if (isIP(ip) === 6) {
        return !/^(?:::|fc|fd|fe[89ab]|2001:db8:)/i.test(ip);
    }
    return false;
}

function isPublicHost(host) {
    if (isIP(host)) return isPublicIp(host);
    return /^[a-z0-9.-]+$/.test(host) && host.includes('.') &&
        !/(?:^|\.)(?:localhost|local|test|invalid|example|internal)$/.test(host) &&
        !/(?:^|\.)example\.(?:com|net|org)$/.test(host);
}

async function getReader() {
    if (Date.now() < refreshAt) return reader;
    try {
        const response = await fetch(COUNTRY_DB_URL, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error('Country database unavailable');
        reader = new Reader(Buffer.from(await response.arrayBuffer()));
        refreshAt = Date.now() + DAY;
    } catch {
        // A temporary lookup failure must not prevent generating the subscription.
        refreshAt = Date.now() + 60000;
    }
    return reader;
}

function countryForIp(db, ip) {
    if (!isPublicIp(ip)) return undefined;
    try {
        const record = db.get(ip);
        return [record?.country?.iso_code, record?.registered_country?.iso_code]
            .find(code => /^[A-Z]{2}$/.test(code || ''));
    } catch {
        return undefined;
    }
}

async function resolveHost(host) {
    if (isIP(host)) return [host];
    for (const type of ['A', 'AAAA']) {
        try {
            const url = new URL('https://cloudflare-dns.com/dns-query');
            url.searchParams.set('name', host);
            url.searchParams.set('type', type);
            const response = await fetch(url, {
                headers: { Accept: 'application/dns-json' },
                signal: AbortSignal.timeout(3000)
            });
            if (!response.ok) continue;
            const result = await response.json();
            const addresses = (result.Answer || []).map(answer => answer.data).filter(isPublicIp);
            if (addresses.length) return addresses;
        } catch { }
    }
    return [];
}

export async function lookupNodeCountries(servers) {
    const hosts = [...new Set(servers.map(normalizeHost).filter(isPublicHost))];
    const result = new Map();
    if (!hosts.length) return result;
    const db = await getReader();
    if (!db) return result;

    const codes = new Map();
    // Bound external DNS requests to avoid exhausting Worker subrequest quotas.
    const domains = hosts.filter(host => !isIP(host)).slice(0, 16);
    for (const host of hosts.filter(host => isIP(host))) {
        codes.set(host, countryForIp(db, host));
    }
    for (let index = 0; index < domains.length; index += 4) {
        await Promise.all(domains.slice(index, index + 4).map(async host => {
            const addresses = await resolveHost(host);
            const countries = [...new Set(addresses.map(ip => countryForIp(db, ip)).filter(Boolean))];
            // A multi-region DNS endpoint does not identify a single location.
            if (countries.length === 1) codes.set(host, countries[0]);
        }));
    }
    for (const server of servers) {
        const code = codes.get(normalizeHost(server));
        if (code) result.set(server, code);
    }
    return result;
}
