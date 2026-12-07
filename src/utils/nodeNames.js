import { decodeBase64, encodeBase64, parseCountryFromNodeName, COUNTRY_DATA } from '../utils.js';

const PROTOCOL_LABELS = {
    ss: 'SS', shadowsocks: 'SS', vmess: 'VMess', vless: 'VLESS',
    trojan: 'Trojan', hysteria: 'Hy2', hysteria2: 'Hy2', hy2: 'Hy2',
    tuic: 'TUIC', anytls: 'AnyTLS'
};

export function needsShortNodeName(name) {
    return typeof name === 'string' && (
        Array.from(name).length > 24 || /^[a-zA-Z0-9]{20,}$/.test(name)
    );
}

function allocateNodeNames(nodes, reservedNames = []) {
    const used = new Set([...reservedNames, ...nodes.map(node => node.name)]
        .flatMap(name => typeof name === 'string' ? [name, name.trim()] : [name]));
    const counters = new Map();
    return nodes.map(({ name, type }) => {
        if (!needsShortNodeName(name)) return name;
        const key = String(type).toLowerCase();
        const protocol = Object.hasOwn(PROTOCOL_LABELS, key) ? PROTOCOL_LABELS[key] : 'Node';
        const country = parseCountryFromNodeName(name) || Object.values(COUNTRY_DATA).find(item => name.includes(item.emoji));
        const prefix = country ? `${country.emoji} ${protocol}` : protocol;
        let index = counters.get(prefix) || 0;
        let candidate;
        do {
            candidate = `${prefix}-${String(++index).padStart(2, '0')}`;
        } while (used.has(candidate));
        counters.set(prefix, index);
        used.add(candidate);
        return candidate;
    });
}

export function createNodeNameAliases(nodes, reservedNames) {
    const names = allocateNodeNames(nodes, reservedNames);
    return new Map(nodes.flatMap(({ name }, index) => name === names[index] ? [] : [[name, names[index]]]));
}

export function escapeNodeNamePattern(name) {
    return name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Rewrite only fields that reference node names, never addresses or credentials.
export function rewriteNodeReferences(config, aliases, fields) {
    const normalized = new Map([...aliases].map(([name, alias]) => [name.trim(), alias]));
    const replace = value => typeof value === 'string'
        ? aliases.get(value) ?? normalized.get(value.trim()) ?? value
        : value;
    const visit = value => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
            value.forEach(visit);
            return;
        }
        for (const [key, entry] of Object.entries(value)) {
            if (fields.includes(key)) {
                value[key] = Array.isArray(entry) ? entry.map(replace) : replace(entry);
            }
            visit(value[key]);
        }
    };
    visit(config);
}

function readShareLink(link) {
    const type = link.split('://')[0].toLowerCase();
    if (!Object.hasOwn(PROTOCOL_LABELS, type)) return { link };
    const hashIndex = link.indexOf('#');
    const fragment = hashIndex >= 0 ? decodeURIComponent(link.slice(hashIndex + 1)) : '';
    if (type === 'vmess') {
        const payload = JSON.parse(decodeBase64(link.slice(link.indexOf('://') + 3, hashIndex >= 0 ? hashIndex : undefined)));
        return {
            link, type, name: fragment || payload.ps,
            rename: name => `vmess://${encodeBase64(JSON.stringify({ ...payload, ps: name }))}${hashIndex >= 0 ? '#' + encodeURIComponent(name) : ''}`
        };
    }
    return {
        link, type, name: fragment,
        rename: name => link.slice(0, hashIndex + 1) + encodeURIComponent(name)
    };
}

export function simplifyShareLinkNames(links) {
    const nodes = links.map(link => {
        try { return readShareLink(link); } catch { return { link }; }
    });
    const names = allocateNodeNames(nodes);
    return nodes.map((node, index) => names[index] !== node.name ? node.rename(names[index]) : node.link);
}
