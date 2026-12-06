import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─────────────────────────────────────────────────────────────────────────
// The guard this covers exists because `requireAdmin` was hand-copied into
// five route files and OMITTED from a sixth — /api/admin/osint, which then
// let anonymous callers publish to the public /intel page (§59).
//
// Every test here is a denial path, because that is the direction that fails
// dangerously. A guard that wrongly allows is a breach; a guard that wrongly
// denies is a bug report.
// ─────────────────────────────────────────────────────────────────────────

const getUser = vi.fn();
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser } }),
}));

const maybeSingle = vi.fn();
vi.mock('@/lib/supabaseAdmin', () => ({
  supabaseAdmin: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
  },
}));

const { requireAdmin } = await import('@/lib/adminGuard');

const req = (token) =>
  new Request('https://www.scoutit.space/api/admin/osint', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

const signedIn = (aal = null) =>
  getUser.mockResolvedValue({ data: { user: { id: 'u1', ...(aal ? { aal } : {}) } }, error: null });
const staffRow = (s) => maybeSingle.mockResolvedValue({ data: s, error: null });

const makeJwtWithAal = (aal) => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'u1', aal })).toString('base64url');
  return `${header}.${payload}.sig`;
};

describe('requireAdmin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
  });

  it('denies a request with no Authorization header', async () => {
    const r = await requireAdmin(req(null));
    expect(r.status).toBe(401);
    expect(r.user).toBeUndefined();
    // Must not even attempt a role lookup without a token.
    expect(getUser).not.toHaveBeenCalled();
  });

  // Regression: the Headers API trims values, so `Bearer` with no token does
  // not match a naive `.replace("Bearer ", "")` and yields the literal string
  // "Bearer" as the credential. This test found that in the guard itself.
  it.each([
    ['Bearer', 'scheme with no token'],
    ['Bearer    ', 'scheme with only whitespace'],
    ['sometoken', 'no scheme at all'],
    ['Basic abc123', 'wrong scheme'],
  ])('denies %s (%s) without attempting a session lookup', async (headerValue) => {
    const r = await requireAdmin(
      new Request('https://www.scoutit.space/api/admin/osint', {
        headers: { Authorization: headerValue },
      })
    );
    expect(r.status).toBe(401);
    expect(getUser).not.toHaveBeenCalled();
  });

  it('denies an invalid session', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: new Error('bad jwt') });
    expect((await requireAdmin(req('t'))).status).toBe(401);
  });

  it.each([
    { name: 'AuthRetryableFetchError', status: 0 },
    { name: 'AuthApiError', status: 503 },
    { name: 'AuthApiError', status: 429 },
  ])('reports Auth dependency failure as unavailable ($name/$status)', async (error) => {
    getUser.mockResolvedValue({ data: { user: null }, error });
    const result = await requireAdmin(req('synthetic'));
    expect(result).toEqual({ error: 'Service unavailable', status: 503 });
    expect(maybeSingle).not.toHaveBeenCalled();
  });

  it('fails closed when the Auth client throws', async () => {
    getUser.mockRejectedValueOnce(new Error('private diagnostic'));
    await expect(requireAdmin(req('synthetic'))).resolves.toEqual({ error: 'Service unavailable', status: 503 });
    expect(maybeSingle).not.toHaveBeenCalled();
  });

  it('distinguishes a failed staff query from absent membership', async () => {
    signedIn('aal2');
    maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'private database diagnostic' } });
    expect(await requireAdmin(req('synthetic'))).toEqual({ error: 'Service unavailable', status: 503 });
  });

  it('fails closed when the staff query throws', async () => {
    signedIn('aal2');
    maybeSingle.mockRejectedValueOnce(new Error('private database diagnostic'));
    await expect(requireAdmin(req('synthetic'))).resolves.toEqual({ error: 'Service unavailable', status: 503 });
  });

  it('denies a signed-in user with no admin_users row', async () => {
    signedIn();
    staffRow(null);

    const r = await requireAdmin(req('t'));
    expect(r.status).toBe(403);
    expect(r.user).toBeUndefined();
  });

  it('denies an inactive admin_users account', async () => {
    signedIn();
    staffRow({ id: 'u1', tier: 3, is_finance: true, active: false });
    expect((await requireAdmin(req('t'))).status).toBe(403);
  });

  it('denies when the staff lookup errors', async () => {
    signedIn();
    maybeSingle.mockResolvedValue({ data: null, error: new Error('db down') });
    expect((await requireAdmin(req('t'))).status).toBe(503);
  });

  it('denies an invalid tier value rather than assuming it is fine (Rule 6)', async () => {
    signedIn();
    staffRow({ id: 'u1', tier: 0, is_finance: false, active: true });
    expect((await requireAdmin(req('t'))).status).toBe(403);
  });

  it('enforces minTier strictly', async () => {
    signedIn();
    staffRow({ id: 'u1', tier: 1, is_finance: false, active: true });
    expect((await requireAdmin(req('t'), { minTier: 2 })).status).toBe(403);

    staffRow({ id: 'u1', tier: 2, is_finance: false, active: true });
    const allowed = await requireAdmin(req('t'), { minTier: 2 });
    expect(allowed.error).toBeUndefined();
    expect(allowed.userId).toBe('u1');
    expect(allowed.tier).toBe(2);
  });

  it('enforces requireFinance without Super Admin bypass', async () => {
    signedIn();
    staffRow({ id: 'u1', tier: 3, is_finance: false, active: true });
    expect((await requireAdmin(req('t'), { minTier: 2, requireFinance: true })).status).toBe(403);

    staffRow({ id: 'u1', tier: 2, is_finance: true, active: true });
    const allowed = await requireAdmin(req('t'), { minTier: 2, requireFinance: true });
    expect(allowed.error).toBeUndefined();
    expect(allowed.isFinance).toBe(true);
  });

  it('enforces requireAal2 against JWT assurance claim', async () => {
    signedIn('aal1');
    staffRow({ id: 'u1', tier: 3, is_finance: true, active: true });
    expect((await requireAdmin(req(makeJwtWithAal('aal1')), { requireAal2: true })).status).toBe(403);

    const allowed = await requireAdmin(req(makeJwtWithAal('aal2')), { requireAal2: true });
    expect(allowed.error).toBeUndefined();
    expect(allowed.userId).toBe('u1');
  });

  it('allows active Tier 1 Agent on default requireAdmin', async () => {
    signedIn();
    staffRow({ id: 'u1', email: 'agent@scoutit.space', display_name: 'Agent', tier: 1, is_finance: false, active: true });

    const r = await requireAdmin(req('t'));
    expect(r.error).toBeUndefined();
    expect(r.userId).toBe('u1');
    expect(r.tier).toBe(1);
    expect(r.isFinance).toBe(false);
  });
});
