export function StagingTools() {
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  return <nav className="staging-tools" aria-label="Staging navigation">
    <strong>Staging</strong>
    <a href="/welcome" aria-current={path === '/welcome' ? 'page' : undefined}>Welcome</a>
    <a href="/" aria-current={path === '/' ? 'page' : undefined}>Workspace</a>
    <a href="/feature-flags" aria-current={path === '/feature-flags' ? 'page' : undefined}>Staging settings</a>
    <form method="post" action="/staging/logout">
      <button type="submit">Sign out of staging</button>
    </form>
  </nav>;
}
