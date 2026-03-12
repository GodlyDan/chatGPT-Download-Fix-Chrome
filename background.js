const ext = globalThis.browser ?? globalThis.chrome;
const useBrowserPromises = typeof globalThis.browser !== 'undefined';

const STATE_KEY = 'state';
const MAX_LOGS = 200;

function getLastErrorMessage() {
  if (!ext?.runtime?.lastError) return '';
  return String(ext.runtime.lastError.message || ext.runtime.lastError);
}

function storageGet(key) {
  if (useBrowserPromises) {
    return ext.storage.local.get(key);
  }

  return new Promise((resolve, reject) => {
    ext.storage.local.get(key, (result) => {
      const err = getLastErrorMessage();
      if (err) {
        reject(new Error(err));
        return;
      }
      resolve(result || {});
    });
  });
}

function storageSet(value) {
  if (useBrowserPromises) {
    return ext.storage.local.set(value);
  }

  return new Promise((resolve, reject) => {
    ext.storage.local.set(value, () => {
      const err = getLastErrorMessage();
      if (err) {
        reject(new Error(err));
        return;
      }
      resolve();
    });
  });
}

function downloadsDownload(options) {
  if (useBrowserPromises) {
    return ext.downloads.download(options);
  }

  return new Promise((resolve, reject) => {
    ext.downloads.download(options, (downloadId) => {
      const err = getLastErrorMessage();
      if (err) {
        reject(new Error(err));
        return;
      }
      resolve(downloadId);
    });
  });
}

function tabsCreate(options) {
  if (useBrowserPromises) {
    return ext.tabs.create(options);
  }

  return new Promise((resolve, reject) => {
    ext.tabs.create(options, (tab) => {
      const err = getLastErrorMessage();
      if (err) {
        reject(new Error(err));
        return;
      }
      resolve(tab);
    });
  });
}

async function loadState() {
  const stored = await storageGet(STATE_KEY);
  return (
    stored[STATE_KEY] || {
      logs: [],
      lastCapture: null,
      downloadIds: {},
    }
  );
}

async function saveState(state) {
  await storageSet({ [STATE_KEY]: state });
}

async function addLog(level, event, data = {}) {
  const state = await loadState();

  state.logs.push({
    ts: new Date().toISOString(),
    level,
    event,
    data,
  });

  state.logs = state.logs.slice(-MAX_LOGS);
  await saveState(state);
}

function safeFilename(name) {
  return (
    String(name || 'chatgpt-download')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .trim()
      .slice(0, 180) || 'chatgpt-download'
  );
}

function filenameFromRequestUrl(requestUrl) {
  try {
    const parsed = new URL(requestUrl);
    const sandboxPath = parsed.searchParams.get('sandbox_path') || '';
    const piece = sandboxPath.split('/').filter(Boolean).pop();
    if (piece) {
      return safeFilename(decodeURIComponent(piece));
    }
  } catch {}

  return null;
}

function filenameFromDirectUrl(directUrl) {
  try {
    const parsed = new URL(directUrl);
    const piece = parsed.pathname.split('/').filter(Boolean).pop();
    if (piece) {
      return safeFilename(decodeURIComponent(piece));
    }
  } catch {}

  return null;
}

async function rememberCapture(capture) {
  const state = await loadState();
  state.lastCapture = capture;
  await saveState(state);
}

async function startDirectDownload(capture, source) {
  const filename =
    capture.filename ||
    filenameFromRequestUrl(capture.requestUrl) ||
    filenameFromDirectUrl(capture.directUrl) ||
    'chatgpt-download';

  await addLog('debug', 'DIRECT_URL', {
    source,
    requestUrl: capture.requestUrl,
    directUrl: capture.directUrl,
    filename,
  });

  try {
    const downloadId = await downloadsDownload({
      url: capture.directUrl,
      filename,
      saveAs: false,
      conflictAction: 'uniquify',
    });

    const state = await loadState();
    state.downloadIds[String(downloadId)] = {
      ...capture,
      filename,
    };
    await saveState(state);

    await addLog('debug', 'DOWNLOAD_STARTED', {
      source,
      downloadId,
      filename,
      directUrl: capture.directUrl,
    });

    return {
      ok: true,
      downloadId,
      filename,
    };
  } catch (error) {
    await addLog('error', 'DOWNLOAD_THROW', {
      source,
      error: String(error),
      directUrl: capture.directUrl,
      filename,
    });

    return {
      ok: false,
      error: String(error),
    };
  }
}

async function handleCapture(capture, source) {
  if (!capture || !capture.directUrl) {
    return {
      ok: false,
      error: 'No directUrl present.',
    };
  }

  capture.filename =
    capture.filename ||
    filenameFromRequestUrl(capture.requestUrl) ||
    filenameFromDirectUrl(capture.directUrl) ||
    'chatgpt-download';

  await rememberCapture(capture);
  return startDirectDownload(capture, source);
}

ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') {
    sendResponse?.({ ok: false, error: 'Invalid message.' });
    return false;
  }

  (async () => {
    if (message.type === 'DIRECT_URL_CAPTURE') {
      sendResponse(
        await handleCapture(
          {
            requestUrl: message.requestUrl || '',
            directUrl: message.directUrl || '',
            filename: message.filename || '',
          },
          message.source || 'page-hook'
        )
      );
      return;
    }

    if (message.type === 'HOOK_LOG') {
      await addLog(
        message.level || 'debug',
        message.event || 'HOOK_LOG',
        message.data || {}
      );
      sendResponse({ ok: true });
      return;
    }

    if (message.type === 'GET_STATE') {
      sendResponse(await loadState());
      return;
    }

    if (message.type === 'REDOWNLOAD_LAST') {
      const state = await loadState();

      if (!state.lastCapture) {
        sendResponse({
          ok: false,
          error: 'No captured direct URL yet.',
        });
        return;
      }

      sendResponse(await startDirectDownload(state.lastCapture, 'popup-redownload'));
      return;
    }

    if (message.type === 'OPEN_LAST') {
      const state = await loadState();

      if (!state.lastCapture?.directUrl) {
        sendResponse({
          ok: false,
          error: 'No captured direct URL yet.',
        });
        return;
      }

      const tab = await tabsCreate({
        url: state.lastCapture.directUrl,
        active: true,
      });

      await addLog('debug', 'OPENED_DIRECT_URL_TAB', {
        tabId: tab?.id,
        directUrl: state.lastCapture.directUrl,
      });

      sendResponse({
        ok: true,
        tabId: tab?.id,
      });
      return;
    }

    if (message.type === 'CLEAR_LOGS') {
      const state = await loadState();
      state.logs = [];
      await saveState(state);
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: 'Unknown message type.' });
  })().catch(async (error) => {
    try {
      await addLog('error', 'MESSAGE_HANDLER_THROW', {
        error: String(error),
        messageType: message?.type || '',
      });
    } catch {}

    sendResponse({
      ok: false,
      error: String(error),
    });
  });

  return true;
});

ext.downloads.onChanged.addListener((delta) => {
  void (async () => {
    const id = String(delta.id);
    const state = await loadState();
    const meta = state.downloadIds[id];

    if (!meta) return;

    const payload = {
      downloadId: delta.id,
      directUrl: meta.directUrl,
      filename: meta.filename,
    };

    if (delta.state) {
      payload.state = delta.state.current;
    }

    if (delta.error) {
      payload.error = delta.error.current;
    }

    if (delta.filename) {
      payload.finalFilename = delta.filename.current;
    }

    await addLog('debug', 'DOWNLOAD_CHANGED', payload);
  })().catch(() => {});
});