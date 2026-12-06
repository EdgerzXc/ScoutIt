import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { expandDeepIntel } from '../airtable.js';

describe('expandDeepIntel', () => {
  it('should parse valid JSON correctly', () => {
    const validJson = JSON.stringify({ DI_Ceiling: "3m" });
    const result = expandDeepIntel(validJson);
    expect(result.DI_Ceiling).toBe("3m");
    expect(result["Clear Ceiling Height"]).toBe("3m");
  });

  it('should fallback to empty object on invalid JSON', () => {
    const invalidJson = "{ invalid_json: true ";
    const result = expandDeepIntel(invalidJson);
    expect(result).toEqual({});
  });

  it('should fallback to empty object on empty string', () => {
    const emptyStr = "";
    const result = expandDeepIntel(emptyStr);
    expect(result).toEqual({});
  });

  it('should fallback to empty object on null or undefined', () => {
    expect(expandDeepIntel(null)).toEqual({});
    expect(expandDeepIntel(undefined)).toEqual({});
  });

  it('should not override existing label if already present', () => {
    const jsonStr = JSON.stringify({ DI_Ceiling: "3m", "Clear Ceiling Height": "4m" });
    const result = expandDeepIntel(jsonStr);
    expect(result.DI_Ceiling).toBe("3m");
    expect(result["Clear Ceiling Height"]).toBe("4m");
  });
});


// ─────────────────────────────────────────────────────────────────────────
// A field that exists in Airtable and has no consumer in code is invisible:
// nothing errors, nothing logs, the feature just quietly does nothing. That is
// how SEO_Title, Floor_Plans and Verification_Status each hid for months
// (AIRTABLE_COMPRESSION_PLAN F1/F2/F3), and how Related_Property hid until
// 2026-08-20 despite being the strongest article↔property signal in the base.
//
// This asserts the wiring, not the data. The Airtable records are empty today;
// the mapping still has to survive.
// ─────────────────────────────────────────────────────────────────────────
describe('fetchIntel field wiring', () => {
  const source = readFileSync('src/lib/airtable.js', 'utf8');

  it('maps Related_Property, the link field that drives "About this property"', () => {
    expect(source).toContain('relatedPropertyIds');
    expect(source).toContain('f.Related_Property');
  });

  it('defends against Airtable returning a non-array for the link field', () => {
    // An empty link field is omitted from the payload entirely rather than
    // returned as [], so the guard is doing real work on every article that
    // has no related property — which is currently all of them.
    expect(source).toContain('Array.isArray(f.Related_Property) ? f.Related_Property : []');
  });

  it('preserves article location and district for property-market matching', () => {
    expect(source).toContain('location:     f.Location');
    expect(source).toContain('district:     f.District');
  });
});

// A-146: insertProperty omitted SEO_* while updateProperty wrote them — every
// first-published row shipped without SEO until an update happened. The insert
// now mirrors the update, conditionally (absent writes nothing, never blank).
describe('insertProperty carries SEO like updateProperty', () => {
  const postPayload = async (data) => {
    const seen = [];
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      seen.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ records: [{ id: 'rec1', fields: { Slug: 'x' } }] }) };
    }));
    const { insertProperty } = await import('../airtable.js');
    await insertProperty('keyTest', 'appTest', data);
    vi.unstubAllGlobals();
    return seen[0].records[0].fields;
  };

  const base = { title: 'T', location: 'L', type: 'commercial', details: {} };

  it('writes SEO fields on insert when provided', async () => {
    const fields = await postPayload({
      ...base,
      seo_title: 'T', seo_description: 'D', seo_json_ld: '{}',
    });
    expect(fields.SEO_Title).toBe('T');
    expect(fields.SEO_Description).toBe('D');
    expect(fields.SEO_JSON_LD).toBe('{}');
  });

  it('writes nothing SEO-shaped when absent', async () => {
    const fields = await postPayload(base);
    expect(fields.SEO_Title).toBeUndefined();
    expect(fields.SEO_Description).toBeUndefined();
    expect(fields.SEO_JSON_LD).toBeUndefined();
  });

  it('mirrors the longitude-first PostGIS point used by staff corrections at first publication', async () => {
    const coordinates = Buffer.alloc(25);
    coordinates.writeUInt8(1);
    coordinates.writeUInt32LE(0x20000001, 1);
    coordinates.writeUInt32LE(4326, 5);
    coordinates.writeDoubleLE(121.0437, 9);
    coordinates.writeDoubleLE(14.5547, 17);
    const fields = await postPayload({ ...base, coordinates: coordinates.toString("hex") });
    expect(fields).toMatchObject({ Longitude: 121.0437, Latitude: 14.5547 });
  });
});

describe('A-354 — updateProperty record binding and formula safety', () => {
  it('rejects a mismatched canonical address before touching the bound record', async () => {
    const fetchMock=vi.fn().mockResolvedValue({ok:true,json:async()=>({records:[{id:'recBound',fields:{Slug:'different-address'}}]})});
    vi.stubGlobal('fetch',fetchMock);
    try {
      const {updateProperty}=await import('../airtable.js');
      await expect(updateProperty('fixture-key','appFixture','confirmed-listing',{airtable_record_id:'recBound',approved_for_scoutit:false})).rejects.toMatchObject({name:'AirtableRecordConflictError'});
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {vi.unstubAllGlobals();}
  });
  it.each([false, undefined, true])('checks the verified withdrawal receipt when approval is %s', async (approval) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ records: [{ id: 'recBound', fields: { Slug: 'confirmed-listing' } }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: 'recBound', fields: { Slug: 'confirmed-listing', Approved_For_ScoutIt: approval } }),
      });
    vi.stubGlobal('fetch', fetchMock);
    try {
      const { unpublishBoundProperty } = await import('../airtable.js');
      const operation = unpublishBoundProperty('keyTest', 'appTest', { slug: 'confirmed-listing', recordId: 'recBound' });
      if (approval === true) await expect(operation).rejects.toThrow('did not confirm withdrawal');
      else await expect(operation).resolves.toBeUndefined();
      expect(fetchMock.mock.calls[1][0]).toContain('/recBound');
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).fields).toEqual({ Approved_For_ScoutIt: false });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('escapes formula characters, requests maxRecords=2, and refuses ambiguous matches', async () => {
    const seenUrls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      seenUrls.push(String(url));
      return {
        ok: true,
        json: async () => ({
          records: [
            { id: 'rec_owner_1', fields: { Slug: "makati's-tower" } },
            { id: 'rec_owner_2', fields: { Slug: "makati's-tower" } },
          ],
        }),
      };
    }));
    const { updateProperty, isAirtableAmbiguousRecordError } = await import('../airtable.js');
    let caught = null;
    try {
      await updateProperty('keyTest', 'appTest', "makati's-tower", { title: "Makati's Tower" });
    } catch (err) {
      caught = err;
    }
    vi.unstubAllGlobals();
    expect(seenUrls[0]).toContain('maxRecords=2');
    expect(decodeURIComponent(seenUrls[0])).toContain("{Slug}='makati\\'s-tower'");
    expect(caught).toBeTruthy();
    expect(isAirtableAmbiguousRecordError(caught)).toBe(true);
  });

  it('refuses to overwrite an Airtable record that does not match the bound airtable_record_id', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        records: [{ id: 'rec_other_owner', fields: { Slug: 'shared-title' } }],
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { updateProperty, isAirtableRecordConflictError } = await import('../airtable.js');
    let caught = null;
    try {
      await updateProperty('keyTest', 'appTest', 'shared-title', {
        title: 'Shared Title',
        details: { airtable_record_id: 'rec_expected_owner' },
      });
    } catch (err) {
      caught = err;
    }
    vi.unstubAllGlobals();
    expect(caught).toBeTruthy();
    expect(isAirtableRecordConflictError(caught)).toBe(true);
    // Only the GET lookup should have fired; PATCH must never execute
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
