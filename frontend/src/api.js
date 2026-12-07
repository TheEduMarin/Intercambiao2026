/** Cliente del API. Todo va con cookies de sesión (credentials: include). */
async function request(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    // Respuesta sin cuerpo JSON (por ejemplo un 502 del proxy).
  }
  if (!res.ok) {
    const err = new Error(data?.error ?? `Error ${res.status}`);
    err.status = res.status;
    err.code = data?.code; // p. ej. 'fuera_de_region'
    err.ip = data?.ip;
    throw err;
  }
  return data;
}

export const api = {
  me: () => request('/me'),
  createGroup: (payload) => request('/groups', { method: 'POST', body: payload }),
  joinGroup: (payload) => request('/groups/join', { method: 'POST', body: payload }),
  login: (payload) => request('/login', { method: 'POST', body: payload }),
  logout: (todas = false) => request('/logout', { method: 'POST', body: { todas } }),
  switchGroup: (code) => request('/switch', { method: 'POST', body: { code } }),
  group: () => request('/group'),
  updateWishlist: (wishlist) => request('/me', { method: 'PATCH', body: { wishlist } }),
  updateGroup: (payload) => request('/group', { method: 'PATCH', body: payload }),
  removeMember: (memberId) => request(`/group/members/${memberId}`, { method: 'DELETE' }),
  setExclusions: (pairs) => request('/group/exclusions', { method: 'PUT', body: { pairs } }),
  setSchedule: (drawAt) => request('/group/schedule', { method: 'PUT', body: { drawAt } }),
  draw: () => request('/group/draw', { method: 'POST' }),
  resetDraw: () => request('/group/reset-draw', { method: 'POST' }),
  assignment: () => request('/assignment'),
};
