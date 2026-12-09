/** Open the full Research Brain app page in a new tab, optionally at a specific anchor/route. */
export function openAppPage(hash?: string): void {
  const hashPart = hash ? (hash.startsWith("#") ? hash : `#${hash}`) : "";
  if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
    const url = chrome.runtime.getURL(`app.html${hashPart}`);
    if (chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({ url });
      return;
    }
    window.open(url, "_blank");
    return;
  }
  window.open(`./app.html${hashPart}`, "_blank");
}
