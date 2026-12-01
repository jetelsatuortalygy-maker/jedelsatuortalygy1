import { Fragment } from 'react';

/**
 * Minimal, safe Markdown renderer for legal placeholders (headings and paragraphs only).
 * Renders text nodes — never raw HTML — so admin-edited content cannot inject scripts.
 */
export function Markdown({ source, className }: { source: string; className?: string }) {
  const blocks = source.split(/\n{2,}/);
  return (
    <div className={`prose-md ${className ?? ''}`}>
      {blocks.map((b, i) => {
        const line = b.trim();
        if (line.startsWith('## ')) return <h2 key={i}>{line.slice(3)}</h2>;
        if (line.startsWith('# ')) return <h1 key={i}>{line.slice(2)}</h1>;
        return (
          <p key={i}>
            {line.split('\n').map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {l}
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
