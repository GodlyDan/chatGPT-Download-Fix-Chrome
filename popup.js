const ext = globalThis.browser ?? globalThis.chrome;
const useBrowserPromises = typeof globalThis.browser !== 'undefined';

function getLastErrorMessage() {
  if (!ext?.runtime?.lastError) return '';
  return String(ext.runtime.lastError.message || ext.runtime.lastError);
}

function sendMessage(message) {
  if (useBrowserPromises) {
    return ext.runtime.sendMessage(message);
  }

  return new Promise((resolve, reject) => {
    ext.runtime.sendMessage(message, (response) => {
      const err = getLastErrorMessage();
      if (err) {
        reject(new Error(err));
        return;
      }
      resolve(response);
    });
  });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatJson(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

async function refresh() {
  const summaryNode = document.getElementById('summary');
  const captureNode = document.getElementById('capture');
  const logsNode = document.getElementById('logs');

  try {
    const state = await sendMessage({ type: 'GET_STATE' });
    const logs = Array.isArray(state?.logs) ? state.logs.slice().reverse() : [];
    const lastCapture = state?.lastCapture ?? null;

    if (summaryNode) {
      summaryNode.textContent = `${logs.length} log entr${logs.length === 1 ? 'y' : 'ies'}`;
    }

    if (captureNode) {
      captureNode.textContent = lastCapture
        ? formatJson(lastCapture)
        : 'No direct URL captured yet.';
    }

    if (logsNode) {
      logsNode.innerHTML = logs
        .map((log) => {
          const event = escapeHtml(log?.event ?? 'UNKNOWN_EVENT');
          const ts = escapeHtml(log?.ts ?? '');
          const level = escapeHtml(log?.level ?? 'debug');
          const data = escapeHtml(formatJson(log?.data ?? {}));

          return `
            <div style="padding:8px 0;border-top:1px solid #ddd;">
              <div style="font-weight:600;">${event}</div>
              <div style="opacity:.75;font-size:12px;">${ts} · ${level}</div>
              <pre style="white-space:pre-wrap;word-break:break-word;margin:6px 0 0;">${data}</pre>
            </div>
          `;
        })
        .join('');
    }
  } catch (error) {
    if (summaryNode) {
      summaryNode.textContent = 'Error loading state';
    }

    if (captureNode) {
      captureNode.textContent = String(error);
    }

    if (logsNode) {
      logsNode.textContent = '';
    }
  }
}

function setup() {
  const redownloadButton = document.getElementById('redownload');
  const openButton = document.getElementById('open');
  const clearButton = document.getElementById('clear');

  if (redownloadButton) {
    redownloadButton.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'REDOWNLOAD_LAST' });
      } catch {}
      await refresh();
    });
  }

  if (openButton) {
    openButton.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'OPEN_LAST' });
      } catch {}
      await refresh();
    });
  }

  if (clearButton) {
    clearButton.addEventListener('click', async () => {
      try {
        await sendMessage({ type: 'CLEAR_LOGS' });
      } catch {}
      await refresh();
    });
  }

  void refresh();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setup, { once: true });
} else {
  setup();
}