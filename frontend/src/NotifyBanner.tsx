import { useState } from 'react'
import { BellRing, X } from 'lucide-react'
import { alertDevice, enableDeviceAlerts } from './admin/service'

const DISMISSED = 'restaurant-notify-banner-dismissed'

type State = 'on' | 'ask' | 'blocked' | 'insecure' | 'unsupported'

function current(): State {
  if (typeof window === 'undefined') return 'unsupported'
  // Chrome refuses notifications on a plain http:// address other than localhost, without saying why.
  if (!window.isSecureContext) return 'insecure'
  if (typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'ask'
}

/**
 * A strip under the top bar on every signed-in screen until this device shows Chrome notifications: one tap
 * turns them on, and when Chrome will not allow them it says why and how to fix it. Can be hidden on a device
 * that should stay quiet (it then lives only in the bell menu).
 */
export default function NotifyBanner({ on, onEnabled }: { /** Already turned on (also from the bell menu). */ on: boolean; onEnabled: () => void }) {
  const [state, setState] = useState<State>(current)
  const [hidden, setHidden] = useState(() => localStorage.getItem(DISMISSED) === '1')

  if (on || hidden || state === 'on' || state === 'unsupported') return null

  async function turnOn() {
    const result = await enableDeviceAlerts()
    if (result === 'granted') {
      setState('on')
      onEnabled()
      alertDevice('Notifications are on', 'New orders, ready dishes and bill requests will show here.', 'restaurant-test')
    } else {
      setState(current() === 'ask' ? 'blocked' : current())
    }
  }

  function hide() {
    localStorage.setItem(DISMISSED, '1')
    setHidden(true)
  }

  return (
    <div className={'notify-banner ' + state} role="region" aria-label="Chrome notifications">
      <BellRing size={18} aria-hidden="true" />
      <div className="notify-banner-text">
        {state === 'ask' && (
          <>
            <strong>Turn on notifications on this tablet</strong>
            <span>New orders, ready dishes and bill requests then show as Chrome notifications, even on another tab.</span>
          </>
        )}
        {state === 'blocked' && (
          <>
            <strong>Chrome is blocking notifications for this app</strong>
            <span>Tap the icon left of the address bar → Permissions (or Site settings) → Notifications → Allow, then reload.</span>
          </>
        )}
        {state === 'insecure' && (
          <>
            <strong>Chrome does not allow notifications on this address</strong>
            <span>
              Open the app through its https:// address. On a local network: open <code>chrome://flags</code>, find
              "Insecure origins treated as secure", add <code>{window.location.origin}</code>, choose Enabled and tap
              Relaunch.
            </span>
          </>
        )}
      </div>
      {state === 'ask' && (
        <button type="button" className="notify-banner-on" onClick={() => void turnOn()}>
          Turn on
        </button>
      )}
      <button type="button" className="notify-banner-close" onClick={hide} aria-label="Hide this message">
        <X size={16} />
      </button>
    </div>
  )
}
