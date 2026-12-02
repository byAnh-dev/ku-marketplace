import { registerRootComponent } from 'expo';

import App from './App';

// The iOS keyboard can pan and resize the visual viewport independently of the
// layout viewport. Size the app to the visible area while preserving pinch zoom.
if (typeof document !== 'undefined' && window.visualViewport) {
  const viewport = window.visualViewport;
  const fitViewport = () => {
    if (viewport.scale !== 1) return;
    document.documentElement.style.setProperty('--viewport-height', `${viewport.height}px`);
    document.documentElement.style.setProperty('--viewport-top', `${viewport.pageTop}px`);
  };
  fitViewport();
  viewport.addEventListener('resize', fitViewport);
  viewport.addEventListener('scroll', fitViewport);
}
registerRootComponent(App);
