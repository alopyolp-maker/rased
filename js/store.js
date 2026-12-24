const KEY = 'rased_state_v1';

export function defaultState() {
  return {
    network: { ip: null, latency: null, speed: null, history: [] },
    wifi: { networks: [], scannedAt: null, scanSource: null },
    room: { findings: {}, unknownDevices: [] },
    modem: { checks: {}, gateway: null, plan: null },
    devices: { raw: '', list: [], trusted: {} },
    ai: {
      settings: { preset: 'coarena-openai', format: 'openai', baseUrl: 'https://coarena.ai/api/v1', model: 'gpt-6-1-sol', apiKey: '', relay: '' },
      report: null,
      chat: [],
    },
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    const saved = JSON.parse(raw) || {};
    const base = defaultState();
    return {
      ...base,
      ...saved,
      network: { ...base.network, ...(saved.network || {}) },
      wifi: { ...base.wifi, ...(saved.wifi || {}) },
      room: { ...base.room, ...(saved.room || {}) },
      modem: { ...base.modem, ...(saved.modem || {}) },
      devices: { ...base.devices, ...(saved.devices || {}) },
      ai: {
        ...base.ai,
        ...(saved.ai || {}),
        settings: { ...base.ai.settings, ...((saved.ai || {}).settings || {}) },
        chat: Array.isArray(saved.ai && saved.ai.chat) ? saved.ai.chat.slice(-30) : [],
      },
    };
  } catch {
    return defaultState();
  }
}

export function persist(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* التخزين غير متاح */
  }
}
