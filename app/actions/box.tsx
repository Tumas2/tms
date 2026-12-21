import { createAction } from 'remix/router'

import { routes } from '../routes.ts'
import { AppSettingsPanel, BoxBluetoothPanel, BoxPowerPanel, BoxScreenPanel, BoxServerPanel, BoxWifiPanel, DevicePageTitle } from '../ui/public/box.tsx'
import { BoxRemotePanel } from '../ui/public/box-remote.tsx'
import { Document } from './document.tsx'

// "This box": the TMS box's own settings, from its TV app; "This computer" in the
// desktop app, with the app's own settings. Elsewhere the page says it's only in the apps.
export const boxPage = createAction(routes.box, (context) =>
  context.render(
    <Document title="This box" nav="box">
      <div class="box-page">
        <DevicePageTitle />
        <AppSettingsPanel />
        <BoxScreenPanel />
        <BoxWifiPanel />
        <BoxBluetoothPanel />
        <BoxRemotePanel />
        <BoxServerPanel />
        <BoxPowerPanel />
      </div>
    </Document>,
  ),
)
