import { useMemo, useRef, useState } from 'react';

export interface Option {
  value: string;
  label: string;
}

// A compact chip multi-select with a searchable dropdown. No external deps.
export function MultiSelect({
  options,
  selected,
  onChange,
  placeholder = 'Select…',
  disabled = false,
}: {
  options: Option[];
  selected: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);

  const byValue = useMemo(() => new Map(options.map((o) => [o.value, o.label])), [options]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options
      .filter((o) => !selected.includes(o.value))
      .filter((o) => !q || o.label.toLowerCase().includes(q))
      .slice(0, 50);
  }, [options, selected, query]);

  function add(v: string) {
    onChange([...selected, v]);
    setQuery('');
  }
  function remove(v: string) {
    onChange(selected.filter((x) => x !== v));
  }

  return (
    <div className="ms" ref={boxRef}>
      <div
        className={`ms-control ${disabled ? 'disabled' : ''}`}
        onClick={() => !disabled && setOpen((o) => !o)}
      >
        {selected.length === 0 && <span className="ms-placeholder">{placeholder}</span>}
        {selected.map((v) => (
          <span className="chip" key={v} onClick={(e) => e.stopPropagation()}>
            {byValue.get(v) ?? v}
            <span className="chip-x" onClick={() => remove(v)}>×</span>
          </span>
        ))}
      </div>
      {open && !disabled && (
        <div className="ms-menu">
          <input
            className="ms-search"
            autoFocus
            placeholder="Search…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="ms-options">
            {filtered.length === 0 && <div className="ms-empty">No matches</div>}
            {filtered.map((o) => (
              <div className="ms-option" key={o.value} onClick={() => add(o.value)}>
                {o.label}
              </div>
            ))}
          </div>
          <div className="ms-foot">
            <button className="btn small" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
