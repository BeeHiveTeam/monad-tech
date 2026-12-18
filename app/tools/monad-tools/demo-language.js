// Call once on mount with the demo iframe. Dispose the listeners on unmount.
export function attachDemoLanguage(frame) {
  const key = "monad-tools.language.v1";
  const demoURL = new URL(frame.src, window.location.href);
  if (demoURL.origin !== window.location.origin || demoURL.pathname !== "/monad-tools-demo.html")
    throw new Error("Expected a local Monad Tools demo");
  let language = "en";
  try {
    if (localStorage.getItem(key) === "ru") language = "ru";
  } catch {
    // A visitor who disabled storage can still change languages.
  }
  function restore() {
    // A sandboxed frame has an opaque origin. Send only the public locale.
    frame.contentWindow?.postMessage("monad-tools:restore:" + language, "*");
  }
  function receive(event) {
    if (!frame.contentWindow || event.source !== frame.contentWindow || event.origin !== "null") return;
    if (event.data === "monad-tools:ready") return restore();
    if (event.data !== "monad-tools:language:en" && event.data !== "monad-tools:language:ru") return;
    language = event.data === "monad-tools:language:en" ? "en" : "ru";
    try {
      localStorage.setItem(key, language);
    } catch {
      // Blocked storage only limits persistence.
    }
  }
  window.addEventListener("message", receive);
  frame.addEventListener("load", restore);
  restore();
  return () => {
    window.removeEventListener("message", receive);
    frame.removeEventListener("load", restore);
  };
}

