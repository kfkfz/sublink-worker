export const formLogicFn = (t) => {
    window.formData = function () {
        // Inline parseSurgeConfigInput to make it available in toString()
        const parseSurgeValue = (rawValue = '') => {
            const trimmed = rawValue.trim();
            if (trimmed === '') return '';
            const unquoted = trimmed.replace(/^"(.*)"$/, '$1');
            const lower = unquoted.toLowerCase();
            if (lower === 'true') return true;
            if (lower === 'false') return false;
            if (/^-?\d+(\.\d+)?$/.test(unquoted)) return Number(unquoted);
            return unquoted;
        };

        const convertSurgeIniToJson = (content) => {
            const lines = content.split(/\r?\n/);
            const config = {};
            let currentSection = null;
            const ensureObject = (key) => {
                if (!config[key]) config[key] = {};
                return config[key];
            };
            const ensureArray = (key) => {
                if (!config[key]) config[key] = [];
                return config[key];
            };
            for (const rawLine of lines) {
                const line = rawLine.trim();
                if (!line || line.startsWith(';') || line.startsWith('#')) continue;
                const sectionMatch = line.match(/^\[(.+)]$/);
                if (sectionMatch) {
                    currentSection = sectionMatch[1].trim();
                    continue;
                }
                if (!currentSection) continue;
                const sectionName = currentSection.toLowerCase();
                if (sectionName === 'general' || sectionName === 'replica') {
                    const equalsIndex = line.indexOf('=');
                    if (equalsIndex === -1) continue;
                    const key = line.slice(0, equalsIndex).trim();
                    const value = line.slice(equalsIndex + 1).trim();
                    if (!key) continue;
                    const target = ensureObject(sectionName);
                    target[key] = parseSurgeValue(value);
                } else if (sectionName === 'proxy') {
                    ensureArray('proxies').push(line);
                } else if (sectionName === 'proxy group') {
                    ensureArray('proxy-groups').push(line);
                } else if (sectionName === 'rule') {
                    ensureArray('rules').push(line);
                } else {
                    ensureArray(sectionName).push(line);
                }
            }
            if (!config.general && !config.replica && !config.proxies && !config['proxy-groups']) {
                throw new Error('Unable to parse Surge INI content');
            }
            return config;
        };

        const parseSurgeConfigInput = (content) => {
            const trimmed = content.trim();
            if (!trimmed) throw new Error('Config content is empty');
            try {
                return { configObject: JSON.parse(trimmed), convertedFromIni: false };
            } catch {
                const converted = convertSurgeIniToJson(content);
                return { configObject: converted, convertedFromIni: true };
            }
        };

        return {
            input: '',
            showAdvanced: false,
            // Accordion states for each section (二级手风琴状态)
            accordionSections: {
                rules: true,        // 规则选择 - 默认展开
                customRules: false, // 自定义规则
                general: false,     // 通用设置
                baseConfig: false,  // 基础配置
                ua: false          // User Agent
            },
            selectedRules: [],
            selectedPredefinedRule: 'compact',
            subconverterCopied: false,
            groupByCountry: false,
            includeAutoSelect: false,
            enableClashUI: false,
            externalController: '',
            externalUiDownloadUrl: '',
            configType: 'singbox',
            configEditor: '',
            savingConfig: false,
            currentConfigId: '',
            saveConfigText: '',
            savingConfigText: '',
            configContentRequiredText: '',
            configSaveFailedText: '',
            configValidationState: '',
            configValidationMessage: '',
            customUA: '',
            loading: false,
            generatedLinks: null,
            shortenedLinks: null,
            showFullLinks: false,
            get activeShortLinks() {
                return this.showFullLinks ? null : this.shortenedLinks;
            },
            shortening: false,
            customShortCode: '',
            historyShortLink: '',
            restoredShortCode: '',
            restoredQuery: '',
            historyMessage: '',
            historyError: false,
            parsingUrl: false,
            parseDebounceTimer: null,
            restoredInputValue: null,
            // These will be populated from window.APP_TRANSLATIONS
            processingText: '',
            convertText: '',
            updateHistoryText: '',
            shortenLinksText: '',
            shorteningText: '',
            showFullLinksText: '',
            showShortLinksText: '',

            init() {
                // Load translations
                if (window.APP_TRANSLATIONS) {
                    this.processingText = window.APP_TRANSLATIONS.processing;
                    this.convertText = window.APP_TRANSLATIONS.convert;
                    this.updateHistoryText = window.APP_TRANSLATIONS.updateHistory;
                    this.shortenLinksText = window.APP_TRANSLATIONS.shortenLinks;
                    this.shorteningText = window.APP_TRANSLATIONS.shortening;
                    this.showFullLinksText = window.APP_TRANSLATIONS.showFullLinks;
                    this.showShortLinksText = window.APP_TRANSLATIONS.showShortLinks;
                    this.saveConfigText = window.APP_TRANSLATIONS.saveConfig;
                    this.savingConfigText = window.APP_TRANSLATIONS.savingConfig;
                    this.configContentRequiredText = window.APP_TRANSLATIONS.configContentRequired;
                    this.configSaveFailedText = window.APP_TRANSLATIONS.configSaveFailed;
                }

                // Load saved data
                this.input = localStorage.getItem('inputTextarea') || '';
                this.showAdvanced = localStorage.getItem('advancedToggle') === 'true';
                this.groupByCountry = localStorage.getItem('groupByCountry') === 'true';
                this.includeAutoSelect = localStorage.getItem('includeAutoSelect') === 'true';
                this.enableClashUI = localStorage.getItem('enableClashUI') === 'true';
                this.externalController = localStorage.getItem('externalController') || '';
                this.externalUiDownloadUrl = localStorage.getItem('externalUiDownloadUrl') || '';
                this.customUA = localStorage.getItem('userAgent') || '';
                this.configEditor = localStorage.getItem('configEditor') || '';
                this.configType = localStorage.getItem('configType') || 'singbox';
                this.customShortCode = localStorage.getItem('customShortCode') || '';
                const initialUrlParams = new URLSearchParams(window.location.search);
                this.currentConfigId = initialUrlParams.get('configId') || '';

                // Load accordion states
                const savedAccordion = localStorage.getItem('accordionSections');
                if (savedAccordion) {
                    try {
                        this.accordionSections = JSON.parse(savedAccordion);
                    } catch (e) {
                        // If parsing fails, keep defaults
                    }
                }

                // Initialize rules
                this.applyPredefinedRule();

                // Watchers to save state
                this.$watch('input', val => {
                    localStorage.setItem('inputTextarea', val);
                    this.handleInputChange(val);
                });
                this.$watch('showAdvanced', val => localStorage.setItem('advancedToggle', val));
                this.$watch('groupByCountry', val => localStorage.setItem('groupByCountry', val));
                this.$watch('includeAutoSelect', val => localStorage.setItem('includeAutoSelect', val));
                this.$watch('enableClashUI', val => localStorage.setItem('enableClashUI', val));
                this.$watch('externalController', val => localStorage.setItem('externalController', val));
                this.$watch('externalUiDownloadUrl', val => localStorage.setItem('externalUiDownloadUrl', val));
                this.$watch('customUA', val => localStorage.setItem('userAgent', val));
                this.$watch('configEditor', val => {
                    localStorage.setItem('configEditor', val);
                    this.resetConfigValidation();
                });
                this.$watch('configType', val => {
                    localStorage.setItem('configType', val);
                    this.resetConfigValidation();
                });
                this.$watch('customShortCode', val => localStorage.setItem('customShortCode', val));
                this.$watch('accordionSections', val => localStorage.setItem('accordionSections', JSON.stringify(val)), { deep: true });
            },

            toggleAccordion(section) {
                this.accordionSections[section] = !this.accordionSections[section];
            },

            applyPredefinedRule() {
                if (this.selectedPredefinedRule === 'custom') return;
                if (this.selectedPredefinedRule === 'compact') {
                    this.groupByCountry = false;
                    this.includeAutoSelect = false;
                }

                // PREDEFINED_RULE_SETS will be injected globally
                const rules = window.PREDEFINED_RULE_SETS;
                if (rules && rules[this.selectedPredefinedRule]) {
                    this.selectedRules = rules[this.selectedPredefinedRule];
                }
            },

            getSubconverterUrl() {
                const origin = window.location.origin;
                const params = new URLSearchParams();

                // Use preset name directly if a predefined rule set is selected
                if (this.selectedPredefinedRule && this.selectedPredefinedRule !== 'custom') {
                    params.append('selectedRules', this.selectedPredefinedRule);
                } else if (this.selectedPredefinedRule === 'custom') {
                    params.append('selectedRules', JSON.stringify(this.selectedRules));
                }

                // Include customRules when available (best-effort; may make URL long)
                try {
                    const customRulesInput = document.querySelector('input[name="customRules"]');
                    const customRules = customRulesInput && customRulesInput.value ? JSON.parse(customRulesInput.value) : [];
                    if (Array.isArray(customRules) && customRules.length > 0) {
                        params.append('customRules', JSON.stringify(customRules));
                    }
                } catch { }

                const compact = this.selectedPredefinedRule === 'compact';
                if (compact || !this.includeAutoSelect) {
                    params.append('include_auto_select', 'false');
                }

                if (!compact && this.groupByCountry) {
                    params.append('group_by_country', 'true');
                }

                // Include lang parameter so subconverter gets correct group names
                const appLang = window.APP_LANG || 'zh-CN';
                if (appLang !== 'zh-CN') {
                    params.append('lang', appLang);
                }

                const queryString = params.toString();
                return origin + '/subconverter' + (queryString ? '?' + queryString : '');
            },

            copySubconverterUrl() {
                const url = this.getSubconverterUrl();
                navigator.clipboard.writeText(url).then(() => {
                    this.subconverterCopied = true;
                    setTimeout(() => this.subconverterCopied = false, 2000);
                }).catch(() => {});
            },

            resetConfigValidation() {
                this.configValidationState = '';
                this.configValidationMessage = '';
            },

            async saveBaseConfig() {
                const content = (this.configEditor || '').trim();
                if (!content) {
                    alert(this.configContentRequiredText || window.APP_TRANSLATIONS.configContentRequired);
                    return;
                }

                let payloadContent = this.configEditor;
                if (this.configType === 'surge') {
                    try {
                        const { configObject } = parseSurgeConfigInput(this.configEditor);
                        payloadContent = JSON.stringify(configObject);
                    } catch (parseError) {
                        const prefix = window.APP_TRANSLATIONS.configValidationError || 'Config validation error:';
                        alert(`${prefix} ${parseError?.message || ''}`.trim());
                        return;
                    }
                }

                this.savingConfig = true;
                try {
                    const response = await fetch('/config', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json'
                        },
                        body: JSON.stringify({
                            type: this.configType,
                            content: payloadContent
                        })
                    });
                    const responseText = await response.text();
                    if (!response.ok) {
                        throw new Error(responseText || response.statusText || 'Request failed');
                    }
                    const configId = responseText.trim();
                    if (!configId) {
                        throw new Error('Missing config ID');
                    }
                    this.currentConfigId = configId;
                    this.updateConfigIdInUrl(configId);

                    const successMessage = window.APP_TRANSLATIONS.saveConfigSuccess || 'Configuration saved successfully!';
                    alert(`${successMessage}\nID: ${configId}`);
                } catch (error) {
                    console.error('Failed to save base config:', error);
                    const errorPrefix = this.configSaveFailedText || window.APP_TRANSLATIONS.configSaveFailed || 'Failed to save configuration';
                    alert(`${errorPrefix}: ${error?.message || 'Unknown error'}`);
                } finally {
                    this.savingConfig = false;
                }
            },

            validateBaseConfig() {
                const content = (this.configEditor || '').trim();
                if (!content) {
                    this.configValidationState = 'error';
                    this.configValidationMessage = this.configContentRequiredText || window.APP_TRANSLATIONS.configContentRequired;
                    return;
                }

                try {
                    if (this.configType === 'clash') {
                        if (!window.jsyaml || !window.jsyaml.load) {
                            throw new Error(window.APP_TRANSLATIONS.parserUnavailable || 'Parser unavailable. Please refresh and try again.');
                        }
                        window.jsyaml.load(content);
                        this.configValidationState = 'success';
                        this.configValidationMessage =
                            window.APP_TRANSLATIONS.validYamlConfig || 'YAML config is valid';
                    } else if (this.configType === 'surge') {
                        parseSurgeConfigInput(this.configEditor);
                        this.configValidationState = 'success';
                        this.configValidationMessage =
                            window.APP_TRANSLATIONS.validJsonConfig || 'JSON config is valid';
                    } else {
                        JSON.parse(content);
                        this.configValidationState = 'success';
                        this.configValidationMessage =
                            window.APP_TRANSLATIONS.validJsonConfig || 'JSON config is valid';
                    }
                } catch (error) {
                    this.configValidationState = 'error';
                    const prefix = window.APP_TRANSLATIONS.configValidationError || 'Config validation error: ';
                    this.configValidationMessage = `${prefix}${error?.message || ''}`;
                }
            },

            clearBaseConfig() {
                if (confirm(window.APP_TRANSLATIONS.confirmClearConfig)) {
                    this.configEditor = '';
                    localStorage.removeItem('configEditor');
                    this.currentConfigId = '';
                    this.updateConfigIdInUrl(null);
                }
            },

            clearAll() {
                if (confirm(window.APP_TRANSLATIONS.confirmClearAll)) {
                    this.input = '';
                    this.generatedLinks = null;
                    this.shortenedLinks = null;
                    this.showFullLinks = false;
                    this.customShortCode = '';
                    this.historyShortLink = '';
                    this.restoredShortCode = '';
                    this.restoredQuery = '';
                    this.historyMessage = '';
                    this.historyError = false;
                    // Also clear from localStorage
                    localStorage.removeItem('customShortCode');
                }
            },

            updateConfigIdInUrl(configId) {
                const url = new URL(window.location.href);
                if (configId) {
                    url.searchParams.set('configId', configId);
                } else {
                    url.searchParams.delete('configId');
                }
                window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
            },

            async submitForm() {
                if (this.loading || this.shortening || this.parsingUrl) return;
                this.loading = true;
                this.shortenedLinks = null; // Reset shortened links when generating new links
                this.showFullLinks = false;
                try {
                    // Get custom rules from the child component via the hidden input
                    const customRulesInput = document.querySelector('input[name="customRules"]');
                    const customRules = customRulesInput && customRulesInput.value ? JSON.parse(customRulesInput.value) : [];

                    // Construct URLs
                    const origin = window.location.origin;
                    const params = new URLSearchParams(this.restoredQuery);
                    params.set('config', this.input);
                    params.set('ua', this.customUA);
                    params.set('selectedRules', this.selectedPredefinedRule === 'compact' ? 'compact' : JSON.stringify(this.selectedRules));
                    params.set('customRules', JSON.stringify(customRules));

                    // Preserve non-UI parameters from a restored link without retaining stale UI options.
                    ['group_by_country', 'include_auto_select', 'enable_clash_ui', 'external_controller',
                        'external_ui_download_url', 'configId'].forEach(key => params.delete(key));
                    const compact = this.selectedPredefinedRule === 'compact';
                    if (!compact && this.groupByCountry) params.append('group_by_country', 'true');
                    if (compact || !this.includeAutoSelect) params.append('include_auto_select', 'false');
                    if (this.enableClashUI) params.append('enable_clash_ui', 'true');
                    if (this.externalController) params.append('external_controller', this.externalController);
                    if (this.externalUiDownloadUrl) params.append('external_ui_download_url', this.externalUiDownloadUrl);

                    // Add configId if present in URL
                    const urlParams = new URLSearchParams(window.location.search);
                    const configId = this.currentConfigId || urlParams.get('configId');
                    if (configId) {
                        params.append('configId', configId);
                    }

                    const queryString = params.toString();

                    this.generatedLinks = {
                        xray: origin + '/xray?' + queryString,
                        singbox: origin + '/singbox?' + queryString,
                        clash: origin + '/clash?' + queryString,
                        surge: origin + '/surge?' + queryString
                    };

                    await this.shortenLinks();

                    // Scroll to results
                    setTimeout(() => {
                        const resultsDiv = document.querySelector('.mt-12');
                        if (resultsDiv) {
                            resultsDiv.scrollIntoView({ behavior: 'smooth' });
                        }
                    }, 100);

                } catch (error) {
                    console.error('Error generating links:', error);
                    alert(window.APP_TRANSLATIONS.errorGeneratingLinks);
                } finally {
                    this.loading = false;
                }
            },

            async shortenLinks() {
                if (this.shortenedLinks || this.shortening || !this.generatedLinks) return;

                this.shortening = true;
                try {
                    const origin = window.location.origin;
                    const shortCode = this.customShortCode.trim();
                    const url = this.generatedLinks.xray;
                    if (shortCode && !/^[a-zA-Z0-9_-]+$/.test(shortCode)) {
                        throw new Error('Invalid short code');
                    }

                    // All clients share one query string and differ only in their route prefix.
                    const response = await fetch(`${origin}/shorten-v2`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(shortCode ? { url, shortCode } : { url })
                    });
                    if (!response.ok) throw new Error('Failed to shorten links');
                    const returnedCode = (await response.text()).trim();
                    if (!/^[a-zA-Z0-9_-]+$/.test(returnedCode)) throw new Error('Invalid short code response');

                    const prefixMap = { xray: 'x', singbox: 'b', clash: 'c', surge: 's' };
                    this.shortenedLinks = Object.fromEntries(Object.entries(prefixMap).map(
                        ([type, prefix]) => [type, `${origin}/${prefix}/${returnedCode}`]
                    ));
                    this.showFullLinks = false;
                } catch (error) {
                    console.error('Error shortening links:', error);
                    alert(window.APP_TRANSLATIONS.shortenFailed);
                } finally {
                    this.shortening = false;
                }
            },

            // Handle input change with debounce
            handleInputChange(val) {
                // Clear previous timer
                if (this.parseDebounceTimer) {
                    clearTimeout(this.parseDebounceTimer);
                }

                // Restoring the original input must not recursively resolve another link.
                const restoredInput = this.restoredInputValue;
                this.restoredInputValue = null;
                if (val === restoredInput) return;
                // If input is empty, don't try to parse
                if (!val || !val.trim()) {
                    return;
                }

                // Debounce for 500ms
                this.parseDebounceTimer = setTimeout(() => {
                    this.tryParseSubscriptionUrl(val.trim());
                }, 500);
            },

            // Check if input looks like a subscription URL
            isSubscriptionUrl(text) {
                // Check if it's a single line URL (not multiple lines)
                if (text.includes('\n')) {
                    return false;
                }

                try {
                    const url = new URL(text);
                    // Check if it matches our short link pattern: /[bcxs]/[code]
                    const pathMatch = url.pathname.match(/^\/([bcxs])\/([a-zA-Z0-9_-]+)$/);
                    if (pathMatch) {
                        return true;
                    }

                    // Check if it's a full subscription URL with query params
                    const fullMatch = url.pathname.match(/^\/(singbox|clash|xray|surge)$/);
                    if (fullMatch && url.search) {
                        return true;
                    }

                    return false;
                } catch {
                    return false;
                }
            },

            async restoreHistoricalShortLink() {
                const text = this.historyShortLink.trim();
                const url = /^[a-zA-Z0-9_-]+$/.test(text)
                    ? `${window.location.origin}/c/${text}`
                    : text;
                return this.tryParseSubscriptionUrl(url, true);
            },

            // Try to parse subscription URL
            async tryParseSubscriptionUrl(text, fromHistory = false) {
                if (this.parsingUrl || this.loading || this.shortening) return;
                const translations = window.APP_TRANSLATIONS || {};
                const setError = (message) => {
                    this.historyError = true;
                    this.historyMessage = message;
                };

                let urlToParse;
                try {
                    urlToParse = new URL(text);
                } catch {
                    if (fromHistory) setError(translations.invalidShortUrl);
                    return;
                }
                const shortMatch = urlToParse.pathname.match(/^\/([bcxs])\/([a-zA-Z0-9_-]+)$/);
                if (fromHistory && (!shortMatch || urlToParse.origin !== window.location.origin)) {
                    setError(translations.invalidShortUrl);
                    return;
                }
                if (!this.isSubscriptionUrl(text) || (shortMatch && urlToParse.origin !== window.location.origin)) return;

                this.parsingUrl = true;
                try {
                    let baseConfig;
                    if (shortMatch) {
                        const response = await fetch(`/resolve?url=${encodeURIComponent(text)}&includeConfig=true`);
                        if (!response.ok) {
                            setError(response.status === 404 ? translations.shortUrlNotFound : translations.historyRestoreFailed);
                            return;
                        }
                        const data = await response.json();
                        urlToParse = new URL(data.originalUrl);
                        baseConfig = data.baseConfig;
                    }

                    if (!urlToParse.searchParams.get('config')) {
                        setError(translations.historyRestoreFailed);
                        return;
                    }
                    // Ignore an automatic lookup if its input was edited while awaiting the response.
                    if (!fromHistory && this.input.trim() !== text) return;

                    this.populateFormFromUrl(urlToParse, baseConfig);
                    this.generatedLinks = null;
                    this.shortenedLinks = null;
                    this.showFullLinks = false;
                    this.restoredShortCode = shortMatch?.[2] || '';
                    this.customShortCode = this.restoredShortCode;
                    this.historyError = false;
                    this.historyMessage = baseConfig === null
                        ? translations.historyBaseConfigMissing
                        : translations.urlParsedSuccess;
                } catch (error) {
                    setError(translations.historyRestoreFailed);
                } finally {
                    this.parsingUrl = false;
                }
            },

            // Populate form fields from parsed URL
            populateFormFromUrl(url, baseConfig) {
                const params = new URLSearchParams(url.search);
                this.restoredQuery = url.search;
                const input = params.get('config') || '';
                if (this.input !== input) this.restoredInputValue = input;
                this.input = input;

                const selectedRules = params.get('selectedRules');
                this.selectedPredefinedRule = 'minimal';
                this.applyPredefinedRule();
                if (Array.isArray(window.PREDEFINED_RULE_SETS?.[selectedRules])) {
                    this.selectedPredefinedRule = selectedRules;
                    this.applyPredefinedRule();
                } else if (selectedRules) {
                    try {
                        const parsed = JSON.parse(selectedRules);
                        if (Array.isArray(parsed)) {
                            this.selectedRules = parsed;
                            this.selectedPredefinedRule = 'custom';
                        }
                    } catch { }
                }

                let customRules = [];
                try {
                    const parsed = JSON.parse(params.get('customRules') || '[]');
                    if (Array.isArray(parsed)) customRules = parsed;
                } catch { }
                window.dispatchEvent?.(new CustomEvent('restore-custom-rules', {
                    detail: { rules: customRules }
                }));

                this.groupByCountry = selectedRules !== 'compact' && params.get('group_by_country') === 'true';
                this.includeAutoSelect = selectedRules !== 'compact' && params.get('include_auto_select') !== 'false';
                this.enableClashUI = params.get('enable_clash_ui') === 'true';
                this.externalController = params.get('external_controller') || '';
                this.externalUiDownloadUrl = params.get('external_ui_download_url') || '';
                this.customUA = params.get('ua') || '';

                const configId = params.get('configId') || '';
                if (this.currentConfigId !== configId) {
                    this.currentConfigId = configId;
                    this.updateConfigIdInUrl(configId);
                }
                const configType = configId.split('_')[0];
                this.configType = ['singbox', 'clash', 'surge'].includes(configType) ? configType : 'singbox';
                this.configEditor = baseConfig ? JSON.stringify(baseConfig, null, 2) : '';
                this.showAdvanced = true;
            }
        }
    }
};
