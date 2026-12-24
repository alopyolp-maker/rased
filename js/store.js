const KEY = 'rased_state_v1';

export function defaultState() {
  return {
    network: { ip: null, latency: null, speed: null },
    wifi: { networks: [] },
    room: { findings: {}, unknownDevices: [] },
    modem: { checks: {}, gateway: null, plan: null },
    ai: { settings: { preset: 'coarena-openai', format: 'openai', baseUrl: 'https://coarena.ai/api/v1', model: 'gpt-6-1-sol', apiKey: '' }, report: null },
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
      ai: {
        ...base.ai,
        ...(saved.ai || {}),
        settings: { ...base.ai.settings, ...((saved.ai || {}).settings || {}) },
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
