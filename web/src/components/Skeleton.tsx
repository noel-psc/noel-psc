export function ArticleSkeleton() {
  return (
    <div role="status" className="record-layout home-skeleton-spread">
      <span className="sr-only">正在读取小记…</span>
      <div className="record skeleton-vinyl" aria-hidden="true">
        <div className="skeleton-block aspect-square w-full rounded-full" />
      </div>
      <header className="home-skeleton">
        <div className="skeleton-block" style={{ height: "2.5rem", width: "62%" }} aria-hidden="true" />
        <div className="skeleton-block" style={{ height: "0.95rem", width: "30%" }} aria-hidden="true" />
      </header>
      <div className="note-text home-skeleton" aria-hidden="true">
        <div className="skeleton-block home-skeleton-line" style={{ width: "96%" }} />
        <div className="skeleton-block home-skeleton-line" style={{ width: "91%" }} />
        <div className="skeleton-block home-skeleton-line" style={{ width: "84%" }} />
        <div className="skeleton-block home-skeleton-line" style={{ width: "68%" }} />
      </div>
    </div>
  );
}
