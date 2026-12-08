type BackHandler = () => void;

const handlerStack: BackHandler[] = [];
let listenerAttached = false;

function syncNativeIntercept() {
  try {
    (window as any).AndroidTimelapseBridge?.setBackIntercept?.(handlerStack.length > 0);
  } catch {
    // Ignore outside Android WebView
  }
}

function onNativeBack() {
  const top = handlerStack[handlerStack.length - 1];
  if (top) {
    top();
  }
}

export function pushBackHandler(handler: BackHandler): () => void {
  if (!listenerAttached) {
    window.addEventListener('rabster:back', onNativeBack);
    listenerAttached = true;
  }
  handlerStack.push(handler);
  syncNativeIntercept();

  return () => {
    const idx = handlerStack.lastIndexOf(handler);
    if (idx >= 0) {
      handlerStack.splice(idx, 1);
    }
    syncNativeIntercept();
  };
}
