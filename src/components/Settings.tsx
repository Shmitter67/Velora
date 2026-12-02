import { useEffect, useState } from 'react';
import { isHex, SYSTEM_DIR } from '../vault/config';
import type { Ctx } from './context';

type Preset = [name: string, hex: string];

const ACCENTS: Preset[] = [
  ['Green', '#3d8b6e'],
  ['Blue', '#2f6fb3'],
  ['Violet', '#7a5cc2'],
  ['Fuchsia', '#d6249f'],
  ['Rose', '#b33a5c'],
  ['Rust', '#b3542f'],
  ['Gold', '#b08a1e'],
  ['Teal', '#2a8a96'],
  ['Slate', '#5b6472'],
];

const BACKGROUNDS: Preset[] = [
  ['Paper', '#fbfaf7'],
  ['White', '#ffffff'],
  ['Light taupe', '#d9cfc4'],
  ['Taupe', '#483c32'],
  ['Slate', '#1b1e25'],
  ['Black', '#101113'],
];

/** Preset swatches, the browser's colour picker, and a hex box, all editing one value. */
function ColorField({
  label,
  value,
  shown,
  presets,
  themeDefault,
  onChange,
}: {
  label: string;
  /** Stored value: a hex colour, or '' when following the theme. */
  value: string;
  /** Colour currently on screen, used to seed the picker when `value` is ''. */
  shown: string;
  presets: Preset[];
  themeDefault?: boolean;
  onChange: (hex: string) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);

  return (
    <div className="field">
      <span>{label}</span>
      <div className="swatches">
        {themeDefault && (
          <button
            className={`swatch auto${value === '' ? ' on' : ''}`}
            title="Match the device's light or dark setting"
            aria-label={`${label}: match the device`}
            onClick={() => onChange('')}
          />
        )}
        {presets.map(([name, hex]) => (
          <button
            key={hex}
            className={`swatch${value.toLowerCase() === hex ? ' on' : ''}`}
            style={{ background: hex }}
            title={name}
            aria-label={`${label}: ${name}`}
            onClick={() => onChange(hex)}
          />
        ))}
      </div>
      <div className="color-row">
        <input
          type="color"
          aria-label={`${label}: pick any colour`}
          value={isHex(value) ? value : shown}
          onChange={(e) => onChange(e.target.value)}
        />
        <input
          className="hex"
          aria-label={`${label}: hex value`}
          placeholder={themeDefault ? 'Match device' : '#rrggbb'}
          value={text}
          spellCheck={false}
          maxLength={7}
          onChange={(e) => {
            const v = e.target.value.trim();
            setText(v);
            const hex = v.startsWith('#') ? v : '#' + v;
            if (isHex(hex)) onChange(hex.toLowerCase());
          }}
          onBlur={() => setText(value)}
        />
      </div>
    </div>
  );
}

function rgbToHex(rgb: string): string {
  const m = rgb.match(/\d+/g);
  if (!m) return '#ffffff';
  return '#' + m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join('');
}

export function Settings({
  ctx,
  vaultName,
  demo,
  onClose,
}: {
  ctx: Ctx;
  vaultName: string;
  demo: boolean;
  onClose: () => void;
}) {
  const c = ctx.config;
  const shownBackground = rgbToHex(getComputedStyle(document.body).backgroundColor);

  const folderField = (label: string, key: 'attachmentsFolder' | 'quickNotesFolder' | 'calendarFile') => (
    <label className="field">
      <span>{label}</span>
      <input
        defaultValue={c[key]}
        onBlur={(e) => {
          const v = e.target.value.trim().replace(/^\/+|\/+$/g, '');
          if (v && v !== c[key]) ctx.setConfig({ [key]: v });
        }}
      />
    </label>
  );

  return (
    <div className="modal-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h2>{vaultName}</h2>
        <p className="muted small">
          Saved to <code>{SYSTEM_DIR}/config.json</code> inside the vault, so every device that opens this folder
          gets the same setup. Custom CSS goes in <code>{SYSTEM_DIR}/style.css</code>.
          {demo && ' The demo vault is stored only in this browser.'}
        </p>

        <ColorField
          label="Background"
          value={c.background}
          shown={shownBackground}
          presets={BACKGROUNDS}
          themeDefault
          onChange={(background) => ctx.setConfig({ background })}
        />

        <ColorField
          label="Accent"
          value={c.accent}
          shown={c.accent}
          presets={ACCENTS}
          onChange={(accent) => ctx.setConfig({ accent })}
        />

        {folderField('Quick notes go to', 'quickNotesFolder')}
        {folderField('Pasted images go to', 'attachmentsFolder')}
        {folderField('Calendar items you add go to', 'calendarFile')}

        <label className="field">
          <span>Text width (px, 0 = fill the window)</span>
          <input
            type="number"
            min={0}
            step={20}
            defaultValue={c.textWidth}
            onBlur={(e) => {
              const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
              if (n !== c.textWidth) ctx.setConfig({ textWidth: n });
            }}
          />
        </label>

        <label className="field">
          <span>Empty the trash after (days, 0 = never)</span>
          <input
            type="number"
            min={0}
            defaultValue={c.trashDays}
            onBlur={(e) => {
              const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
              if (n !== c.trashDays) ctx.setConfig({ trashDays: n });
            }}
          />
        </label>

        <label className="field check">
          <input
            type="checkbox"
            checked={c.htmlNetwork}
            onChange={(e) => ctx.setConfig({ htmlNetwork: e.target.checked })}
          />
          <span>
            Let HTML pages in this vault use the internet
            <small className="muted">
              Off: pages can't load web fonts, CDN scripts or call APIs, and can't send vault content anywhere.
            </small>
          </span>
        </label>

        <label className="field check">
          <input
            type="checkbox"
            checked={c.showSystem}
            onChange={(e) => ctx.setConfig({ showSystem: e.target.checked })}
          />
          <span>
            Show the {SYSTEM_DIR} folder in the file list
            <small className="muted">It holds these settings, pasted images and the trash.</small>
          </span>
        </label>

        <div className="modal-foot">
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
