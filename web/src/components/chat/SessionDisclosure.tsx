import { type ReactNode, useLayoutEffect, useRef } from "react";

interface SessionDisclosureProps {
  label: string;
  count?: number;
  initiallyOpen: boolean;
  children: ReactNode;
}

export function SessionDisclosure({
  label,
  count,
  initiallyOpen,
  children,
}: SessionDisclosureProps) {
  const ref = useRef<HTMLDetailsElement>(null);

  useLayoutEffect(() => {
    if (ref.current) ref.current.open = initiallyOpen;
  }, [initiallyOpen]);

  return (
    <details ref={ref} className="session-disclosure">
      <summary>
        <span className="session-disclosure-label">{label}</span>
        {count == null
          ? null
          : <span className="session-disclosure-count">{count}</span>}
      </summary>
      <div className="session-disclosure-body">{children}</div>
    </details>
  );
}
