export function LoadingScreen({ message = '正在加载游戏…' }: { message?: string }) {
  return <div className="app-loading-screen" role="status" aria-live="polite">
    <div className="app-loading-card">
      <span className="app-loading-logo" aria-hidden="true">✦</span>
      <strong>TableForge</strong>
      <span className="app-loading-spinner" aria-hidden="true"/>
      <p>{message}</p>
    </div>
  </div>;
}
