import { useEffect, useRef, useState } from 'react';

// In-app replacements for window.prompt / confirm / alert, which embedded browsers often don't support.

interface Request {
  kind: 'prompt' | 'confirm' | 'alert';
  title: string;
  detail?: string;
  value?: string;
  ok?: string;
  resolve: (v: any) => void;
}

let show: ((r: Request | null) => void) | null = null;

function open<T>(req: Omit<Request, 'resolve'>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    if (!show) return resolve(fallback);
    show({ ...req, resolve });
  });
}

export const ask = {
  /** Resolves to the entered text, or null if cancelled. */
  prompt: (title: string, value = '', detail?: string, ok = 'OK') =>
    open<string | null>({ kind: 'prompt', title, value, detail, ok }, null),
  confirm: (title: string, detail?: string, ok = 'OK') =>
    open<boolean>({ kind: 'confirm', title, detail, ok }, false),
  alert: (title: string, detail?: string) => open<void>({ kind: 'alert', title, detail, ok: 'OK' }, undefined),
};

export function DialogHost() {
  const [req, setReq] = useState<Request | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const okButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    show = setReq;
    return () => {
      show = null;
    };
  }, []);

  useEffect(() => {
    if (!req) return;
    if (req.kind === 'prompt') {
      input.current?.focus();
      input.current?.select();
    } else okButton.current?.focus();
  }, [req]);

  if (!req) return null;

  const finish = (value: unknown) => {
    setReq(null);
    req.resolve(value);
  };
  const cancel = () => finish(req.kind === 'prompt' ? null : req.kind === 'confirm' ? false : undefined);
  const accept = () => finish(req.kind === 'prompt' ? (input.current?.value ?? '') : req.kind === 'confirm' ? true : undefined);

  return (
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <form
        className="modal dialog"
        onSubmit={(e) => {
          e.preventDefault();
          accept();
        }}
        onKeyDown={(e) => e.key === 'Escape' && cancel()}
      >
        <h3>{req.title}</h3>
        {req.detail && <p className="muted small">{req.detail}</p>}
        {req.kind === 'prompt' && <input ref={input} defaultValue={req.value} />}
        <div className="modal-foot">
          {req.kind !== 'alert' && (
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          )}
          <button ref={okButton} type="submit" className="primary">
            {req.ok}
          </button>
        </div>
      </form>
    </div>
  );
}
