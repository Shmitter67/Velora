import { useEffect, useState } from 'react';
import {
  canPickFolders,
  demoVault,
  forgetVault,
  hasPermission,
  lastVaultId,
  listVaults,
  openVault,
  pickVault,
  type SavedVault,
} from '../vault/registry';
import type { OpenVault } from '../vault/types';

export function VaultPicker({ auto, onOpen }: { auto: boolean; onOpen: (v: OpenVault) => void }) {
  const [vaults, setVaults] = useState<SavedVault[] | null>(null);
  const [error, setError] = useState('');
  const supported = canPickFolders();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const all = await listVaults();
      if (cancelled) return;
      const last = auto ? all.find((v) => v.id === lastVaultId()) : undefined;
      // Only skip the picker when the browser already remembers the permission.
      if (last && (await hasPermission(last, false).catch(() => false))) {
        if (!cancelled) onOpen(await openVault(last));
        return;
      }
      setVaults(all);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (fn: () => Promise<SavedVault>) => {
    setError('');
    try {
      const v = await fn();
      if (!(await hasPermission(v, true))) {
        setError(`Access to "${v.name}" was not granted.`);
        return;
      }
      onOpen(await openVault(v));
    } catch (e: any) {
      // A cancelled dialog and a browser that refuses folder access both report "aborted",
      // so say what to do in the second case instead of failing silently.
      if (e?.name === 'AbortError') {
        setError(
          "No folder was opened. If you did choose one, this browser blocked access to it: open this page in Chrome or Edge instead (the browser built into the Claude app can't open folders).",
        );
      } else setError(e?.message ?? String(e));
    }
  };

  if (!vaults) return <div className="picker" />;

  return (
    <div className="picker">
      <div className="picker-card">
        <h1>Velora</h1>
        <p className="muted">Pick a folder to use as a vault. Files stay on this device; nothing is uploaded.</p>

        {vaults.length > 0 && (
          <ul className="vault-list">
            {vaults.map((v) => (
              <li key={v.id}>
                <button className="vault-row" onClick={() => run(async () => v)}>
                  <span className="vault-name">{v.name}</span>
                  <span className="muted small">
                    {v.demo ? 'Stored in this browser' : `Opened ${new Date(v.lastOpened).toLocaleDateString()}`}
                  </span>
                </button>
                <button
                  className="ghost small"
                  title="Remove from this list. The folder and its files are not touched."
                  onClick={async () => {
                    await forgetVault(v.id);
                    setVaults(await listVaults());
                  }}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="picker-actions">
          <button className="primary" disabled={!supported} onClick={() => run(pickVault)}>
            Open a folder as a vault
          </button>
          {!vaults.some((v) => v.demo) && (
            <button onClick={() => run(demoVault)}>Try the demo vault</button>
          )}
        </div>

        {!supported && (
          <p className="notice">
            This browser can't open local folders. Use Chrome or Edge. In Brave, turn on
            <code> brave://flags/#file-system-access-api</code> and restart the browser.
          </p>
        )}
        {error && <p className="notice error">{error}</p>}
      </div>
    </div>
  );
}
