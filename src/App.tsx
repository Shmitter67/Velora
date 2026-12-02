import { useState } from 'react';
import { DialogHost } from './components/dialogs';
import { VaultPicker } from './components/VaultPicker';
import { Workspace } from './components/Workspace';
import type { OpenVault } from './vault/types';

export default function App() {
  const [vault, setVault] = useState<OpenVault | null>(null);
  // Reopen the last vault automatically on first load, but not after the user chose "Switch vault".
  const [auto, setAuto] = useState(true);

  return (
    <>
      {vault ? (
        <Workspace
          key={vault.id}
          vault={vault}
          onSwitch={() => {
            setAuto(false);
            // The open file belongs to this vault; don't carry it into the next one.
            history.replaceState(null, '', location.pathname + location.search);
            setVault(null);
          }}
        />
      ) : (
        <VaultPicker auto={auto} onOpen={setVault} />
      )}
      <DialogHost />
    </>
  );
}
