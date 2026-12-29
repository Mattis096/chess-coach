// Service worker : simple relais, sans état. Chrome peut le tuer entre deux messages.
import './whitelist.js';

const { isAllowed } = globalThis.ChessCoachWhitelist;
const OFFSCREEN = 'offscreen.html';
const TYPES = new Set(['analyse', 'explain', 'judge', 'opening', 'replay']);

// Hors d'une partie contre l'ordinateur, l'icône est grisée et aucun panneau n'existe.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.action.disable().catch(() => {});

/** Le panneau n'existe que pour les onglets autorisés ; ailleurs, Chrome le retire. */
function setPanel(tabId, enabled) {
  const path = `sidepanel.html?tab=${tabId}`;
  chrome.sidePanel.setOptions(enabled ? { tabId, enabled, path } : { tabId, enabled }).catch(() => {});
  (enabled ? chrome.action.enable(tabId) : chrome.action.disable(tabId)).catch(() => {});
  if (enabled) chrome.action.setTitle({ tabId, title: 'Ouvrir chess-coach' }).catch(() => {});
}

/** Seulement pour ne pas créer deux documents à la fois ; sans importance s'il est perdu. */
let creating = null;

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN)],
  });
  if (contexts.length > 0) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN,
      reasons: ['WORKERS'],
      justification: 'Le moteur WebAssembly tourne dans un Worker, impossible dans un service worker.',
    })
    .finally(() => {
      creating = null;
    });
  await creating;
}

async function relay(message, tab) {
  const forward = () => chrome.runtime.sendMessage({ ...message, target: 'offscreen', tab });
  await ensureOffscreen();
  try {
    return await forward();
  } catch {
    // Le document s'est fermé pour inactivité entre la vérification et l'envoi.
    await ensureOffscreen();
    return forward();
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target !== 'service-worker') return false;
  const fromTab =
    sender.id === chrome.runtime.id &&
    sender.tab?.id !== undefined &&
    sender.origin === 'https://www.chess.com';
  if (fromTab && message.type === 'cancel') {
    // Toujours accepté : arrêter un calcul est sans risque, même hors liste blanche.
    chrome.runtime
      .sendMessage({ target: 'offscreen', type: 'cancel', tab: sender.tab.id })
      .catch(() => {});
    return false;
  }
  if (fromTab && message.type === 'panel') {
    setPanel(sender.tab.id, message.enabled === true && isAllowed(message.url));
    return false;
  }
  if (fromTab && message.type === 'open-panel' && isAllowed(message.url)) {
    // Sans attente entre les deux : Chrome n'ouvre le panneau que pendant le clic.
    setPanel(sender.tab.id, true);
    chrome.sidePanel.open({ tabId: sender.tab.id }).catch(() => {});
    return false;
  }
  const trusted = fromTab && isAllowed(message.url) && TYPES.has(message.type);
  if (!trusted) {
    sendResponse({ ok: false, error: 'page non autorisée' });
    return false;
  }
  relay(message, sender.tab.id).then(sendResponse, (error) => {
    sendResponse({ ok: false, error: String(error?.message ?? error) });
  });
  return true;
});
