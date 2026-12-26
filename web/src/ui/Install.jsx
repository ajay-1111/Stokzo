// How to install Stokzo on one kind of till. The words come from shared/install.json, which the design document reads too.
import GUIDE from '../../../shared/install.json';
import { canInstall, install, installed } from '../lib/install.js';
import { toast, useStore } from '../lib/store.js';

/** A list of steps under a small heading, folded away until wanted. */
const More = ({ title, list }) => <details className="more-steps"><summary>{title}</summary><ul>{list.map(x => <li key={x}>{x}</li>)}</ul></details>;
/** The guide for one kind of device, with a button where the browser allows one. */
export function InstallGuide({ kind }) {
  useStore(); const k = GUIDE.kinds.find(x => x.id === kind) ?? GUIDE.kinds[0];
  return <div className="install">{installed() ? <p><b>Stokzo is installed on this device.</b></p> : canInstall() && <p><button type="button" className="go" id="install" onClick={async () => { if (await install()) toast('Installed. Open it from its new icon'); }}>Install on this device</button></p>}
    <p className="muted">Use {k.use}.</p><ol className="howto">{k.steps.map(x => <li key={x}>{x}</li>)}</ol><More title="Open it by itself in the morning" list={k.start} /><More title="Keep staff inside Stokzo" list={k.lock} /><details className="more-steps"><summary>When something is not right</summary><dl>{GUIDE.trouble.map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}</dl></details></div>;
}
