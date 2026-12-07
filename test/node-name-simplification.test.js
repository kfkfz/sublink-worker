import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { encodeBase64, decodeBase64 } from '../src/utils.js';
import { createTranslator } from '../src/i18n/index.js';

const app = createApp();
const longName = 'b6492c64-4311-4a1a-bdca-0d6e8212cfd1';
const secondLongName = 'e8f03d7657c36bd2ba0fbb3d097fa17b';
const countryLongName = 'Korea-hysteria2-a9f93c8627b13fc9c504e';
const links = [
    `hysteria2://test-password@one.example.com:443?security=tls#${longName}`,
    `hysteria2://test-password@two.example.com:443?security=tls#${secondLongName}`,
    'hysteria2://test-password@three.example.com:443?security=tls#' + encodeURIComponent('未知地区-Hy2-01'),
    'hysteria2://test-password@four.example.com:443?security=tls#Korea-Hy2',
    `hysteria2://test-password@five.example.com:443?security=tls#${countryLongName}`
];
const expectedNames = ['未知地区-Hy2-02', '未知地区-Hy2-03', '未知地区-Hy2-01', 'Korea-Hy2', '韩国-Hy2-01'];
const nodeSelect = createTranslator('en-US')('outboundNames.Node Select');
const request = (client, input = links.join('\n')) => app.request('http://localhost/' + client + '?' + new URLSearchParams({
    config: input, selectedRules: 'compact', lang: 'en-US'
}));

describe('automatic node name simplification', () => {
    it('simplifies long names in Clash without changing node settings and updates selector members', async () => {
        const response = await request('clash');
        expect(response.status).toBe(200);
        const config = yaml.load(await response.text());
        expect(config.proxies.map(proxy => proxy.name)).toEqual(expectedNames);
        expect(config.proxies[0]).toMatchObject({ type: 'hysteria2', server: 'one.example.com', port: 443, password: 'test-password' });
        expect(config['proxy-groups']).toHaveLength(1);
        expect(config['proxy-groups'][0].name).toBe(nodeSelect);
        expect(config['proxy-groups'][0].proxies.slice(0, 5)).toEqual(expectedNames);
    });

    it('simplifies names and keeps Sing-box selectors valid', async () => {
        const response = await request('singbox');
        expect(response.status).toBe(200);
        const config = await response.json();
        expect(config.outbounds.filter(outbound => outbound.server).map(outbound => outbound.tag)).toEqual(expectedNames);
        expect(config.outbounds.find(outbound => outbound.tag === nodeSelect).outbounds.slice(0, 5)).toEqual(expectedNames);
    });

    it('simplifies Surge names and selector members', async () => {
        const response = await request('surge');
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text).toContain('未知地区-Hy2-02 = hysteria2, one.example.com');
        expect(text).toContain(`${nodeSelect} = select, ${expectedNames.join(', ')}`);
        const displayedConfig = text.split('[Proxy]')[1];
        expect(displayedConfig).not.toContain(longName);
        expect(displayedConfig).not.toContain(secondLongName);
    });

    it.each(['clash', 'singbox'])('keeps %s selectors valid when long names have surrounding whitespace', async client => {
        const paddedName = '  ' + longName + '  ';
        const response = await request(client, 'hysteria2://test-password@one.example.com:443?security=tls#' + encodeURIComponent(paddedName));
        expect(response.status).toBe(200);
        if (client === 'clash') {
            const config = yaml.load(await response.text());
            expect(config.proxies[0].name).toBe('未知地区-Hy2-01');
            expect(config['proxy-groups'][0].proxies).toContain('未知地区-Hy2-01');
        } else {
            const config = await response.json();
            expect(config.outbounds.find(outbound => outbound.server).tag).toBe('未知地区-Hy2-01');
            expect(config.outbounds.find(outbound => outbound.tag === nodeSelect).outbounds).toContain('未知地区-Hy2-01');
        }
    });

    it('keeps the Surge selector valid when a long node name contains commas', async () => {
        const name = 'random,token,' + longName;
        const response = await request('surge', 'hysteria2://test-password@one.example.com:443?security=tls#' + encodeURIComponent(name));
        expect(response.status).toBe(200);
        const text = (await response.text()).split('[Proxy]')[1];
        expect(text).toContain('未知地区-Hy2-01 = hysteria2');
        expect(text).toContain(`${nodeSelect} = select, 未知地区-Hy2-01, DIRECT, REJECT`);
    });

    it('handles padded random names in Surge without corrupting assignment syntax', async () => {
        const padded = 'a9f93c8627b13fc9c504e95f627c3fdb==';
        const response = await request('surge', 'hysteria2://test-password@one.example.com:443?security=tls#' + encodeURIComponent(padded));
        expect(response.status).toBe(200);
        const text = (await response.text()).split('[Proxy]')[1];
        expect(text).toContain('未知地区-Hy2-01 = hysteria2, one.example.com');
        expect(text).toContain(`${nodeSelect} = select, 未知地区-Hy2-01`);
        expect(text).not.toContain(padded);
    });

    it('updates raw Xray URI fragments and VMess display names without altering connection fields', async () => {
        const vmess = { v: '2', ps: longName, add: 'vmess.example.com', port: '443', id: '00000000-0000-4000-8000-000000000000', net: 'tcp' };
        const response = await request('xray', [...links, 'vmess://' + encodeBase64(JSON.stringify(vmess))].join('\n'));
        expect(response.status).toBe(200);
        const result = decodeBase64(await response.text()).split('\n');
        for (let index = 0; index < links.length; index += 1) {
            expect(result[index].split('#')[0]).toBe(links[index].split('#')[0]);
            expect(decodeURIComponent(result[index].split('#')[1])).toBe(expectedNames[index]);
        }
        const restoredVmess = JSON.parse(decodeBase64(result[5].slice('vmess://'.length)));
        expect(restoredVmess).toEqual({ ...vmess, ps: '未知地区-VMess-01' });
    });

    it('rewrites explicit upstream proxy group references after renaming', async () => {
        const input = yaml.dump({
            proxies: [{ name: longName, type: 'ss', server: 'example.com', port: 443, cipher: 'aes-128-gcm', password: 'test' }],
            'proxy-groups': [{ name: 'Imported', type: 'select', proxies: [longName] }]
        });
        const response = await request('clash', input);
        expect(response.status).toBe(200);
        const config = yaml.load(await response.text());
        expect(config.proxies[0].name).toBe('未知地区-SS-01');
        expect(config['proxy-groups'].find(group => group.name === 'Imported').proxies).toContain('未知地区-SS-01');
    });

    it('rewrites Sing-box imported group and direct route references', async () => {
        const input = JSON.stringify({
            outbounds: [
                { type: 'shadowsocks', tag: longName, server: 'example.com', server_port: 443, method: 'aes-128-gcm', password: 'test' },
                { type: 'selector', tag: 'Imported', outbounds: [longName] }
            ],
            route: { rules: [{ domain_suffix: ['example.org'], outbound: longName }] }
        });
        const response = await request('singbox', input);
        expect(response.status).toBe(200);
        const config = await response.json();
        expect(config.outbounds.find(outbound => outbound.tag === 'Imported').outbounds).toContain('未知地区-SS-01');
        expect(config.route.rules).toContainEqual({ domain_suffix: ['example.org'], outbound: '未知地区-SS-01' });
    });
});
