import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stampAirtableFreshness } from '@/lib/airtableFreshness';
import { fetchProperties } from '@/lib/airtable';
import { fetchWithRetry } from '@/lib/fetchWithRetry';

vi.mock('@/lib/fetchWithRetry', () => ({ fetchWithRetry: vi.fn() }));

describe('stampAirtableFreshness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fails before fetching when required Airtable configuration is absent', async () => {
    const result = await stampAirtableFreshness({
      slug: 'one-ecom-center',
      isoDate: '2026-08-27T00:00:00.000Z',
      apiKey: '',
      baseId: '',
    });

    expect(result).toEqual({ ok: false, reason: 'missing_configuration' });
    expect(fetchWithRetry).not.toHaveBeenCalled();
  });

  const isoDate = '2026-08-27T00:00:00.000Z';
  const input = { slug: 'one-ecom-center', recordId: 'rec1', isoDate, apiKey: 'key', baseId: 'base' };
  const witness = { id: 'rec1', fields: { Slug: input.slug, Approved_For_ScoutIt: true } };
  const response = (record) => ({ ok: true, json: async () => record });

  it('checks the record identity and patches only Last_Verified_Date', async () => {
    vi.mocked(fetchWithRetry)
      .mockResolvedValueOnce(response(witness))
      .mockResolvedValueOnce(response({ ...witness, fields: { ...witness.fields, Last_Verified_Date: '2026-08-27T08:00:00+08:00' } }))
      .mockResolvedValueOnce(response({ ...witness, fields: { ...witness.fields, Last_Verified_Date: isoDate } }));

    const result = await stampAirtableFreshness(input);

    expect(result).toEqual({ ok: true, recordId: 'rec1' });
    expect(fetchWithRetry).toHaveBeenCalledTimes(3);
    const [lookupUrl, lookupOptions, lookupPolicy] = vi.mocked(fetchWithRetry).mock.calls[0];
    expect(lookupUrl).toBe('https://api.airtable.com/v0/base/PROPERTIES_CMS/rec1');
    expect(lookupOptions).toEqual({ headers: { Authorization: 'Bearer key' }, cache: 'no-store', redirect: 'error' });
    expect(lookupPolicy).toEqual({ circuit: 'airtable-freshness' });
    const patchOptions = vi.mocked(fetchWithRetry).mock.calls[1][1];
    expect(JSON.parse(patchOptions.body)).toEqual({
      fields: { Last_Verified_Date: isoDate },
    });
    expect(vi.mocked(fetchWithRetry).mock.calls[1][0]).toBe(lookupUrl);
  });

  it('requires a binding before fetching', async () => {
    await expect(stampAirtableFreshness({ ...input, recordId: null }))
      .resolves.toEqual({ ok: false, reason: 'missing_identity' });
    expect(fetchWithRetry).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...witness, id: 'rec2' }, 'binding_mismatch'],
    [{ ...witness, fields: { ...witness.fields, Slug: 'former-slug' } }, 'binding_mismatch'],
    [{ ...witness, fields: { Slug: input.slug } }, 'binding_mismatch'],
    [{ ...witness, fields: { ...witness.fields, Last_Verified_Date: '2026-08-28T00:00:00.000Z' } }, 'newer_public_verification'],
  ])('stops before patch when the record fails validation', async (record, reason) => {
    vi.mocked(fetchWithRetry).mockResolvedValueOnce(response(record));
    await expect(stampAirtableFreshness(input)).resolves.toEqual({ ok: false, reason });
    expect(fetchWithRetry).toHaveBeenCalledTimes(1);
  });

  it('requires the receipt to include the matching date', async () => {
    vi.mocked(fetchWithRetry).mockResolvedValueOnce(response(witness)).mockResolvedValueOnce(response(witness));
    await expect(stampAirtableFreshness(input)).resolves.toEqual({ ok: false, reason: 'patch_unconfirmed' });
  });
  it('refuses success when independent readback contradicts a successful PATCH receipt', async () => {
    vi.mocked(fetchWithRetry).mockResolvedValueOnce(response(witness))
      .mockResolvedValueOnce(response({...witness, fields: {...witness.fields, Last_Verified_Date: isoDate}}))
      .mockResolvedValueOnce(response(witness));
    await expect(stampAirtableFreshness(input)).resolves.toEqual({ok: false, reason: 'readback_unconfirmed'});
  });

  it('projects the stamped Airtable date into the public property payload', async () => {
    const isoDate = '2026-08-27T00:00:00.000Z';
    vi.mocked(fetchWithRetry).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        records: [{
          id: 'rec-public',
          fields: {
            Approved_For_ScoutIt: true,
            Title: 'One E-Com Center',
            Slug: 'one-ecom-center',
            Last_Verified_Date: isoDate,
          },
        }],
      }),
    });

    const properties = await fetchProperties('key', 'base');

    expect(properties).toHaveLength(1);
    expect(properties[0]).toMatchObject({
      slug: 'one-ecom-center',
      last_verified_date: isoDate,
    });
  });
});
