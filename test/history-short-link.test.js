import { describe, it, expect, vi } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';
import { PREDEFINED_RULE_SETS } from '../src/config/index.js';
import { createTranslator } from '../src/i18n/index.js';
import { formLogicFn } from '../src/components/formLogic.js';

const origin = 'http://localhost';
const originalInput = 'trojan://test@example.com:443?security=tls#Original';
const updatedInput = 'trojan://test@example.org:443?security=tls#Updated';
const post = (app, path, body) => app.request(origin + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
});

const createTestForm = (app) => {
    const t = createTranslator('en-US');
    let customRules = [];
    const fakeWindow = {
        location: new URL(origin + '/'),
        PREDEFINED_RULE_SETS,
        APP_TRANSLATIONS: Object.fromEntries([
            'shortUrlNotFound', 'invalidShortUrl', 'urlParsedSuccess', 'historyRestoreFailed',
            'historyBaseConfigMissing', 'saveConfigSuccess', 'shortenFailed'
        ].map(key => [key, t(key)])),
        dispatchEvent(event) {
            if (event.type === 'restore-custom-rules') customRules = event.detail.rules;
        }
    };
    fakeWindow.history = {
        replaceState(_, __, path) {
            fakeWindow.location = new URL(path, origin);
        }
    };
    const document = {
        querySelector: (selector) => selector === 'input[name="customRules"]' ? { value: JSON.stringify(customRules) } : null
    };
    const fetch = vi.fn((url, options) => app.request(new URL(url, origin).href, options));
    const alert = vi.fn();
    new Function('window', 'document', 'setTimeout', 'fetch', 'alert', '(' + formLogicFn.toString() + ')()')(
        fakeWindow, document, () => {}, fetch, alert
    );
    return { data: fakeWindow.formData(), fetch, customRules: () => customRules, fakeWindow, alert, t };
};

const createShortLink = async (app, code, options = {}) => {
    const params = new URLSearchParams({ config: originalInput, selectedRules: 'compact', ...options });
    const response = await post(app, '/shorten-v2', {
        url: origin + '/clash?' + params,
        shortCode: code
    });
    expect(response.status).toBe(200);
    return origin + '/c/' + code;
};

describe('restore and update historical short links', () => {
    it('restores by code, edits configuration, and updates every client without changing its short URL', async () => {
        const app = createApp({ kv: new MemoryKVAdapter() });
        const template = { 'mixed-port': 7890 };
        const configResponse = await post(app, '/config', { type: 'clash', content: template });
        expect(configResponse.status).toBe(200);
        const configId = await configResponse.text();
        const customRules = [{ name: 'Example', domain_suffix: ['example.org'] }];
        const originalLink = await createShortLink(app, 'history123', {
            configId, selectedRules: 'balanced', customRules: JSON.stringify(customRules),
            group_by_country: 'true', include_auto_select: 'true', enable_clash_ui: 'true',
            external_controller: '127.0.0.1:9090', external_ui_download_url: 'https://example.org/ui.zip',
            ua: 'example-agent', lang: 'en-US', singbox_version: '1.14'
        });

        const { data, customRules: currentRules, alert } = createTestForm(app);
        data.historyShortLink = 'history123';
        await data.restoreHistoricalShortLink();

        expect(data.input).toBe(originalInput);
        expect(data.restoredShortCode).toBe('history123');
        expect(data.customShortCode).toBe('history123');
        expect(data.selectedPredefinedRule).toBe('balanced');
        expect(data.selectedRules).toEqual(PREDEFINED_RULE_SETS.balanced);
        expect(currentRules()).toEqual(customRules);
        expect(data.groupByCountry).toBe(true);
        expect(data.includeAutoSelect).toBe(true);
        expect(data.enableClashUI).toBe(true);
        expect(data.externalController).toBe('127.0.0.1:9090');
        expect(data.externalUiDownloadUrl).toBe('https://example.org/ui.zip');
        expect(data.customUA).toBe('example-agent');
        expect(data.currentConfigId).toBe(configId);
        expect(data.configType).toBe('clash');
        expect(JSON.parse(data.configEditor)).toEqual(template);
        expect(data.historyError).toBe(false);
        expect(data.generatedLinks).toBeNull();

        // Restoring alone must not change the original subscription.
        const before = await app.request(originalLink);
        expect(new URL(before.headers.get('location')).searchParams.get('config')).toBe(originalInput);

        // The existing base-config editor is still editable and saves a new template.
        data.configEditor = JSON.stringify({ 'mixed-port': 7891 });
        await data.saveBaseConfig();
        expect(data.currentConfigId).not.toBe(configId);
        data.input = updatedInput;
        data.groupByCountry = false;
        data.includeAutoSelect = false;
        data.enableClashUI = false;
        data.externalController = '';
        data.externalUiDownloadUrl = '';
        data.customUA = '';
        await data.submitForm();

        expect(data.shortenedLinks.clash).toBe(originalLink);
        for (const [type, shortLink] of Object.entries(data.shortenedLinks)) {
            const redirect = await app.request(shortLink);
            expect(redirect.status).toBe(302);
            expect(redirect.headers.get('Cache-Control')).toBe('no-store');
            const url = new URL(redirect.headers.get('location'));
            expect(url.pathname).toBe('/' + type);
            expect(url.searchParams.get('config')).toBe(updatedInput);
            expect(url.searchParams.get('lang')).toBe('en-US');
            expect(url.searchParams.get('singbox_version')).toBe('1.14');
            expect(url.searchParams.get('configId')).toBe(data.currentConfigId);
            expect(url.searchParams.get('include_auto_select')).toBe('false');
            expect(url.searchParams.has('group_by_country')).toBe(false);
            expect(url.searchParams.has('enable_clash_ui')).toBe(false);
            expect(url.searchParams.has('external_controller')).toBe(false);
            expect(url.searchParams.has('external_ui_download_url')).toBe(false);
            expect(url.searchParams.get('ua')).toBe('');
            const converted = await app.request(url.href);
            expect(converted.status).toBe(200);
            const body = await converted.text();
            if (type === 'clash') {
                const config = yaml.load(body);
                expect(config['mixed-port']).toBe(7891);
                expect(config.proxies.map(proxy => proxy.name)).toEqual(['Updated']);
            } else if (type === 'singbox') {
                expect(JSON.parse(body).outbounds.some(outbound => outbound.tag === 'Updated')).toBe(true);
            } else if (type === 'surge') {
                expect(body).toContain('Updated = trojan');
            } else {
                expect(atob(body)).toBe(updatedInput);
            }
        }
        const resolved = await app.request(origin + '/resolve?includeConfig=true&url=' + encodeURIComponent(originalLink));
        expect((await resolved.json()).baseConfig).toEqual({ 'mixed-port': 7891 });
        expect(alert).toHaveBeenCalledTimes(1);
    });

    it('restores a second link by full URL and clears stale custom options', async () => {
        const app = createApp({ kv: new MemoryKVAdapter() });
        const configId = await (await post(app, '/config', { type: 'clash', content: { 'mixed-port': 7890 } })).text();
        const first = await createShortLink(app, 'first', {
            configId, selectedRules: 'comprehensive', customRules: JSON.stringify([{ name: 'Example' }]),
            group_by_country: 'true', include_auto_select: 'true', enable_clash_ui: 'true',
            ua: 'old-agent', external_controller: '127.0.0.1:9090'
        });
        const second = await createShortLink(app, 'second', { group_by_country: 'true', include_auto_select: 'true' });
        const { data, customRules, fakeWindow } = createTestForm(app);
        data.historyShortLink = first;
        await data.restoreHistoricalShortLink();
        data.historyShortLink = second;
        await data.restoreHistoricalShortLink();
        expect(data.customShortCode).toBe('second');
        expect(data.selectedPredefinedRule).toBe('compact');
        expect(data.includeAutoSelect).toBe(false);
        expect(data.groupByCountry).toBe(false);
        expect(data.enableClashUI).toBe(false);
        expect(data.externalController).toBe('');
        expect(data.customUA).toBe('');
        expect(data.currentConfigId).toBe('');
        expect(data.configEditor).toBe('');
        expect(customRules()).toEqual([]);
        expect(fakeWindow.location.searchParams.has('configId')).toBe(false);

        // Clearing the restored short code creates a separate subscription.
        data.customShortCode = '';
        data.input = updatedInput;
        await data.submitForm();
        expect(data.shortenedLinks.clash).not.toBe(second);
        const original = await app.request(second);
        expect(new URL(original.headers.get('location')).searchParams.get('config')).toBe(originalInput);
    });

    it('reports missing or foreign links without overwriting the current form', async () => {
        const app = createApp({ kv: new MemoryKVAdapter() });
        const { data, fetch, t } = createTestForm(app);
        data.input = originalInput;
        data.customShortCode = 'existing';
        data.historyShortLink = 'missing';
        await data.restoreHistoricalShortLink();
        expect(data.historyError).toBe(true);
        expect(data.historyMessage).toBe(t('shortUrlNotFound'));
        expect(data.input).toBe(originalInput);
        expect(data.customShortCode).toBe('existing');

        data.historyShortLink = 'https://example.org/c/missing';
        await data.restoreHistoricalShortLink();
        expect(data.historyMessage).toBe(t('invalidShortUrl'));
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('restores pasted short URLs and warns when the referenced base configuration expired', async () => {
        const app = createApp({ kv: new MemoryKVAdapter() });
        const link = await createShortLink(app, 'expired', { configId: 'clash_Expired1' });
        const { data, t } = createTestForm(app);
        data.input = link;
        await data.tryParseSubscriptionUrl(link);
        expect(data.input).toBe(originalInput);
        expect(data.customShortCode).toBe('expired');
        expect(data.currentConfigId).toBe('clash_Expired1');
        expect(data.configEditor).toBe('');
        expect(data.historyMessage).toBe(t('historyBaseConfigMissing'));
    });
});
