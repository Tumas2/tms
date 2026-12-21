import type { Handle } from 'remix/component'

import { consoleIcon } from '../data/consoles.ts'

// A console's icon (RetroArch's, public/consoles/), in the text's colour: the SVG is used as a mask.
export function ConsoleIcon(handle: Handle<{ console: string; size?: number }>) {
  return () => {
    let { console, size = 18 } = handle.props
    return (
      <span
        class="console-icon"
        aria-hidden="true"
        style={`--console-icon: url(${consoleIcon(console)}); width: ${size}px; height: ${size}px`}
      />
    )
  }
}
