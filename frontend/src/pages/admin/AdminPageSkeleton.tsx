/** Skeleton shown while lazy-loaded admin page is loading */
export default function AdminPageSkeleton() {
  return (
    <div className="admin-page" style={{ padding: '16px' }}>
      <div className="admin-skeleton-table" style={{ padding: '16px', marginBottom: '16px' }}>
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="admin-skeleton-row">
            <div className="admin-skeleton-cell" style={{ width: '25%' }} />
            <div className="admin-skeleton-cell" style={{ width: '50%' }} />
            <div className="admin-skeleton-cell" style={{ width: '25%' }} />
          </div>
        ))}
      </div>
    </div>
  );
}
