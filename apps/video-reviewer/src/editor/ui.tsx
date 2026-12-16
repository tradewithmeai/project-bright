import { Link } from 'react-router-dom';

/**
 * The reviewer's own primitives (ReviewPage.tsx:281-314), shared here so the editor looks like the
 * same app: page ground #05070f, hairline white/10 borders, mono uppercase labels, tinted buttons.
 */
export function Frame({ children, title, right, back = '/' }: {
  children: React.ReactNode; title?: React.ReactNode; right?: React.ReactNode; back?: string;
}) {
  return (
    <div className="min-h-screen bg-[#05070f] text-[#e8eaf0]">
      <header className="border-b border-white/10 px-5 py-2.5 flex items-center gap-4">
        <Link to={back} className="font-mono text-[11px] tracking-widest text-white/40 hover:text-white">← BACK</Link>
        <span className="font-semibold text-sm">{title ?? 'Slot maker'}</span>
        <div className="ml-auto">{right}</div>
      </header>
      <main className="p-4">{children}</main>
    </div>
  );
}

export const Box = ({ label, children, right }: { label: string; children: React.ReactNode; right?: React.ReactNode }) => (
  <div className="rounded border border-white/10 bg-white/[0.03] p-3">
    <div className="flex items-center mb-2">
      <div className="font-mono text-[10px] tracking-[0.18em] text-white/35">{label}</div>
      <div className="ml-auto">{right}</div>
    </div>
    {children}
  </div>
);

export const Dim = ({ children }: { children: React.ReactNode }) => (
  <p className="font-mono text-[11px] text-white/25">{children}</p>
);

export const Key = ({ children, onClick, title }: { children: React.ReactNode; onClick: () => void; title?: string }) => (
  <button onClick={onClick} title={title}
    className="px-1.5 py-0.5 rounded border border-white/15 text-white/60 hover:bg-white/10 font-mono text-xs">{children}</button>
);

export const Btn = ({ children, colour, onClick, disabled, title }: {
  children: React.ReactNode; colour: string; onClick: () => void; disabled?: boolean; title?: string;
}) => (
  <button onClick={onClick} disabled={disabled} title={title}
    className="px-3 py-1.5 rounded border text-sm font-semibold disabled:opacity-30 transition"
    style={{ borderColor: `${colour}66`, color: colour, background: `${colour}14` }}>
    {children}
  </button>
);
