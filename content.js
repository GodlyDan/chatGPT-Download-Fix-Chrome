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

(() => {
  if (window.__chatgptDownloadRescueContentInjected) return;
  window.__chatgptDownloadRescueContentInjected = true;

  function injectPageHook() {
    const script = document.createElement('script');
    script.src = ext.runtime.getURL('page-hook.js');
    script.dataset.chatgptDownloadRescue = 'v3';

    (document.documentElement || document.head || document.body).appendChild(script);

    script.addEventListener(
      'load',
      () => {
        script.remove();
      },
      { once: true }
    );
  }

  window.addEventListener(
    'message',
    (event) => {
      if (event.source !== window) return;

      const data = event.data;
      if (!data || data.__chatgptDownloadRescue !== 'v3') return;

      if (data.type === 'DIRECT_URL_CAPTURE') {
        sendMessage({
          type: 'DIRECT_URL_CAPTURE',
          source: data.source || 'page-hook',
          requestUrl: data.requestUrl || '',
          directUrl: data.directUrl || '',
          filename: data.filename || '',
        }).catch(() => {});
        return;
      }

      if (data.type === 'HOOK_LOG') {
        sendMessage({
          type: 'HOOK_LOG',
          level: data.level || 'debug',
          event: data.event || 'HOOK_LOG',
          data: data.data || {},
        }).catch(() => {});
      }
    },
    true
  );

  injectPageHook();
})();