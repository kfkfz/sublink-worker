import { describe, it, expect, vi } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { createTranslator } from '../src/i18n/index.js';
import { formLogicFn } from '../src/components/formLogic.js';
import { PREDEFINED_RULE_SETS } from '../src/config/index.js';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

const app = createApp({ kv: new MemoryKVAdapter() });
const t = createTranslator('en-US');
const nodeSelect = t('outboundNames.Node Select');
const autoSelect = t('outboundNames.Auto Select');
const input = 'trojan://example-password@example.com:443?security=tls#Example';
const url = (client, extra = {}) => `http://localhost/${client}?${new URLSearchParams({
    config: input, selectedRules: 'compact', lang: 'en-US', ...extra
})}`;

describe('compact configuration preset', () => {
    it('defaults the form to compact and preserves the preset when reopening a link', async () => {
        const fakeWindow = {
            PREDEFINED_RULE_SETS,
            location: { origin: 'http://localhost', search: '' }
        };
        const fakeDocument = { querySelector: () => null };
        const fetch = vi.fn((url, options) => app.request(url, options));
        new Function('window', 'document', 'setTimeout', 'fetch', '(' + formLogicFn.toString() + ')()')(fakeWindow, fakeDocument, () => {}, fetch);
        const data = fakeWindow.formData();
        data.applyPredefinedRule();
        expect(data.selectedPredefinedRule).toBe('compact');
        expect(data.includeAutoSelect).toBe(false);
        expect(data.groupByCountry).toBe(false);
        data.input = input;
        // Simulate stale frontend preferences from an earlier advanced subscription.
        data.groupByCountry = true;
        data.includeAutoSelect = true;
        await data.submitForm();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(Object.keys(data.shortenedLinks)).toEqual(['xray', 'singbox', 'clash', 'surge']);
        for (const [type, shortLink] of Object.entries(data.shortenedLinks)) {
            const redirect = await app.request(shortLink);
            expect(redirect.status).toBe(302);
            expect(redirect.headers.get('location')).toBe(data.generatedLinks[type]);
        }
        const link = new URL(data.generatedLinks.clash);
        expect(link.searchParams.get('selectedRules')).toBe('compact');
        expect(link.searchParams.get('include_auto_select')).toBe('false');
        expect(link.searchParams.has('group_by_country')).toBe(false);
        data.selectedPredefinedRule = 'balanced';
        data.populateFormFromUrl(link);
        expect(data.selectedPredefinedRule).toBe('compact');
        expect(data.includeAutoSelect).toBe(false);
        link.searchParams.delete('selectedRules');
        link.searchParams.delete('include_auto_select');
        data.populateFormFromUrl(link);
        expect(data.selectedPredefinedRule).toBe('minimal');
        expect(data.includeAutoSelect).toBe(true);
    });

    it('emits a single Clash selector, direct rules and no unused rule provider', async () => {
        const response = await app.request(url('clash'));
        expect(response.status).toBe(200);
        const config = yaml.load(await response.text());
        expect(config.proxies.map(proxy => proxy.name)).toEqual(['Example']);
        expect(config['proxy-groups'].map(group => group.name)).toEqual([nodeSelect]);
        expect(config['proxy-groups'][0].proxies).toContain('Example');
        expect(config.rules.at(-1)).toBe(`MATCH,${nodeSelect}`);
        expect(config.rules.slice(0, -1).every(rule => rule.includes(',DIRECT'))).toBe(true);
        expect(Object.keys(config['rule-providers']).sort()).toEqual(['cn', 'cn-ip', 'geolocation-cn', 'private-ip']);
        expect(config.dns.enable).toBe(true);
        expect(config['geo-auto-update']).toBeUndefined();
    });

    it.each(['1.11', '1.12', '1.14'])('keeps required sing-box DNS references in %s', async version => {
        const response = await app.request(url('singbox', { singbox_version: version }));
        expect(response.status).toBe(200);
        const config = await response.json();
        expect(config.outbounds.filter(o => o.type === 'selector').map(o => o.tag)).toEqual([nodeSelect]);
        expect(config.outbounds.find(o => o.tag === nodeSelect).outbounds).toContain('Example');
        expect(config.outbounds.some(o => o.type === 'urltest')).toBe(false);
        expect(config.route.final).toBe(nodeSelect);
        expect(config.route.rules.filter(rule => rule.rule_set).every(rule => rule.outbound === 'DIRECT')).toBe(true);
        const ruleSets = config.route.rule_set.map(rule => rule.tag);
        for (const rule of config.dns.rules) {
            if (rule.rule_set) {
                for (const ref of [rule.rule_set].flat()) expect(ruleSets).toContain(ref);
            }
        }
        expect(config.ntp).toBeUndefined();
    });

    it('emits one Surge selector and omits replica settings', async () => {
        const response = await app.request(url('surge'));
        expect(response.status).toBe(200);
        const text = await response.text();
        const groups = text.split('[Proxy Group]')[1].split('[Rule]')[0].trim().split('\n');
        expect(groups).toHaveLength(1);
        expect(groups[0]).toContain(`${nodeSelect} = select, Example`);
        expect(text).toContain(`FINAL,${nodeSelect}`);
        expect(text).not.toContain('[Replica]');
    });

    it('ignores old automatic testing and country flags while preserving explicit custom rule groups', async () => {
        const response = await app.request(url('clash', {
            include_auto_select: 'true',
            group_by_country: 'true',
            customRules: JSON.stringify([{ name: 'Custom', domain_suffix: ['example.org'] }])
        }));
        expect(response.status).toBe(200);
        const config = yaml.load(await response.text());
        expect(config['proxy-groups'].map(group => group.name)).toEqual([nodeSelect, 'Custom']);
        expect(config.rules).toContain('DOMAIN-SUFFIX,example.org,Custom');
    });

    it.each(['clash', 'singbox', 'surge', 'subconverter'])('keeps %s compact with historical grouping flags', async client => {
        const response = await app.request(url(client, {
            config: input.replace('#Example', '#Korea-Hy2'),
            include_auto_select: 'true',
            group_by_country: 'true'
        }));
        expect(response.status).toBe(200);
        const text = await response.text();
        let groups;
        if (client === 'clash') groups = yaml.load(text)['proxy-groups'].map(group => group.name);
        else if (client === 'singbox') groups = JSON.parse(text).outbounds.filter(group => ['selector', 'urltest'].includes(group.type)).map(group => group.tag);
        else if (client === 'surge') groups = text.split('[Proxy Group]')[1].split('[Rule]')[0].trim().split('\n').map(group => group.split(' = ')[0]);
        else groups = text.split('\n').filter(line => line.startsWith('custom_proxy_group=')).map(line => line.split('=')[1].split('`')[0]);
        expect(groups).toEqual([nodeSelect]);
    });

    it('retains legacy preset behavior', async () => {
        const response = await app.request(url('clash', { selectedRules: 'minimal' }));
        expect(response.status).toBe(200);
        const config = yaml.load(await response.text());
        expect(config['proxy-groups'].map(group => group.name)).toContain(t('outboundNames.Fall Back'));
        expect(config['proxy-groups'].map(group => group.name)).toContain(autoSelect);
    });

    it('preserves compact mode through a short-link round trip', async () => {
        const response = await app.request('http://localhost/shorten-v2', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: url('clash', {
                include_auto_select: 'true', group_by_country: 'true'
            }), shortCode: 'compact-test' })
        });
        expect(response.status).toBe(200);
        const redirect = await app.request('http://localhost/c/compact-test');
        expect(redirect.status).toBe(302);
        const target = redirect.headers.get('location');
        expect(new URL(target).searchParams.get('selectedRules')).toBe('compact');
        const config = yaml.load(await (await app.request(target)).text());
        expect(config['proxy-groups'].map(group => group.name)).toEqual([nodeSelect]);
    });

    it('emits one selector for subconverter compact config', async () => {
        const response = await app.request(url('subconverter'));
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text.match(/^custom_proxy_group=/gm)).toHaveLength(1);
        expect(text).toContain(`ruleset=${nodeSelect},[]FINAL`);
        expect(text).toContain('ruleset=DIRECT,[]GEOIP,private');
    });
});
