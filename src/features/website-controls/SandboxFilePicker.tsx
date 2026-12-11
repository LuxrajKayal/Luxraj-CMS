import { useState } from 'react';
import type { BrowserPicker } from './sandbox-files-host';

// Trusted parent UI: the actual browser picker requires activation outside the opaque iframe.
export function useSandboxFilePicker() {
  const [picker, show] = useState<BrowserPicker | null>(null);
  const panel = picker && <section className="app-engine-panel website-window-error" role="dialog" aria-label="Application local file access">
    <h3>{picker.title}</h3><p>{picker.description}</p>
    <button type="button" onClick={picker.choose}>{picker.action}</button>
    <button type="button" onClick={picker.cancel}>Cancel</button>
  </section>;
  return { show, panel };
}
