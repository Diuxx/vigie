// Recharge la page demandée dès que Vigie répond de nouveau.
document.getElementById('port').textContent = location.port || '80';
let busy = false;
async function retry() {
  if (busy) return;
  busy = true;
  try {
    const res = await fetch('/api/projects', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (res.ok) return location.reload();
  } catch { /* toujours injoignable */ }
  busy = false;
}
document.getElementById('retry').onclick = retry;
document.addEventListener('visibilitychange', () => { if (!document.hidden) retry(); });
setInterval(retry, 3000);
